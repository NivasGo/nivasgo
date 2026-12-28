import {
  completeUpload,
  createUpload,
  editPhoto,
  problemCode,
  propertyPhotos,
  readPhotoMaster,
} from "@nivasgo/api-client";
import { errorMessage, type MessageKey } from "@nivasgo/i18n";
import {
  PHOTO_RATIO,
  STRAIGHTEN_MAX,
  ADJUST_MAX,
  cropAt,
  isAutoTallCrop,
  panCentre,
  previewFilter,
  previewLayout,
  workingSize,
  type Rotation,
  isSmallCrop,
} from "@nivasgo/photo-edit";
import { router, useLocalSearchParams, useNavigation, usePreventRemove } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
  type ImageStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon, type IconName } from "@/Icon";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import {
  LABELS,
  freshEdits,
  isPending,
  masterFailure,
  needsDiscardAsk,
  notEditableKey,
  qualityWarnings,
  reEditNotice,
  saveBody,
  sig,
  startItem,
  type Edits,
  type Item,
  type Label,
  type Master,
} from "@/photo-editor-core";
import { clearPhotoDraft, getPhotoDraft } from "@/photo-pick";
import { Note, s } from "@/screen";
import { useSession } from "@/session";
import { Slider } from "@/Slider";
import { color, tokens } from "@/theme";
import { Button, Chip, StateView, Txt } from "@/ui";

type Tab = "crop" | "adjust" | "tag";
const TABS: { id: Tab; icon: IconName; label: MessageKey }[] = [
  { id: "crop", icon: "crop", label: "pe.app.tab.crop" },
  { id: "adjust", icon: "sliders", label: "pe.adjust" },
  { id: "tag", icon: "tag", label: "pe.app.tab.tag" },
];

/**
 * The owner's photo editor in the app (docs/design/proposals/2026-12-09-photo-editor, "2-app-editor"): full screen,
 * tabs Crop · Adjust · Tag, a strip of the photos, ONE Save for all of them. Edits are kept per photo while
 * switching, and ✕ asks before throwing away unsaved ones. It only previews: the numbers go to the API and the
 * server renders from its private master. `mode=new` edits photos just picked (uploaded on Save); `mode=edit`
 * opens the listing's photos at `start`.
 *
 * The editor is a hidden tab, and tabs stay mounted between visits: callers pass a new `open` each time, and the
 * key below remounts the editor, so it shows the photos just picked (or the one tapped), not the last visit's.
 */
export default function PhotoEditorScreen() {
  const { open } = useLocalSearchParams<{ open?: string }>();
  return <PhotoEditor key={open} />;
}

/** The navigation action a held screen removal would have run (iOS swipe-back). */
type RemoveAction = Parameters<
  NonNullable<Parameters<typeof usePreventRemove>[1]>
>[0]["data"]["action"];

function PhotoEditor() {
  const { mode, start, from } = useLocalSearchParams<{
    mode?: string;
    start?: string;
    from?: string;
  }>();
  // Tabs go back to the first tab, so return to the screen that opened the editor by name.
  const leave = useCallback(
    () => router.navigate(from === "check-crops" ? "/owner/check-crops" : "/owner/photos"),
    [from],
  );
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const { width: screenW } = useWindowDimensions();
  const [items, setItems] = useState<Item[] | null>(() =>
    mode === "new" ? getPhotoDraft().map((src, i) => startItem(src, i, undefined)) : null,
  );
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState(0);
  const [tab, setTab] = useState<Tab>("crop");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  // What iOS's swipe-back (or another removal of this screen) wanted to do, held while the person decides.
  const pendingLeave = useRef<RemoveAction | null>(null);
  const navigation = useNavigation();
  const loaded = useRef(false);
  const asked = useRef(new Set<string>());
  const uploaded = useRef(new Map<string, string>()); // new photo key -> photo id, so a retry never uploads twice
  const [coverId, setCoverId] = useState<string | undefined>(undefined);

  // Load the photos once: just picked (a draft) or the listing's own.
  useEffect(() => {
    if (loaded.current) return;
    if (mode === "new") return;
    if (!property) return;
    loaded.current = true;
    withAuth((client) => propertyPhotos({ client, path: { property_id: property.id } })).then(
      (r) => {
        if (!r?.data) return setFailed(true);
        const list = r.data.filter((p) => p.purpose === "listing_photo");
        const first = list[0]?.id;
        setCoverId(first);
        const all = list.map((p, i) => startItem({ kind: "existing", photo: p }, i, first));
        setItems(all);
        setAt(
          Math.max(
            0,
            all.findIndex((it) => it.key === start),
          ),
        );
      },
    );
  }, [mode, property, start, withAuth]);

  useEffect(() => clearPhotoDraft, []);

  const patch = useCallback(
    (key: string, f: (it: Item) => Item) =>
      setItems((all) => all && all.map((it) => (it.key === key ? f(it) : it))),
    [],
  );
  const cur = items?.[at] ?? null;

  // An existing photo: fetch its private master (a short-lived link) when it is first shown.
  useEffect(() => {
    if (!cur || cur.source.kind !== "existing" || cur.master !== null) return;
    if (asked.current.has(cur.key)) return;
    asked.current.add(cur.key);
    const key = cur.key;
    const id = cur.source.photo.id;
    patch(key, (it) => ({ ...it, master: "loading" }));
    withAuth((client) => readPhotoMaster({ client, path: { photo_id: id } })).then((r) => {
      const master: Item["master"] = r?.data
        ? { url: r.data.url, width: r.data.width, height: r.data.height }
        : masterFailure(r ? problemCode(r.error) : "network_error");
      patch(key, (it) => ({ ...it, master }));
    });
  }, [cur, patch, withAuth]);

  const unsaved = !!items && needsDiscardAsk(items);
  const requestClose = useCallback(() => {
    if (busy) return;
    pendingLeave.current = null;
    if (unsaved) setAsking(true);
    else leave();
  }, [busy, unsaved, leave]);

  // iOS has no back button: the edge swipe (and a parent screen being popped) removes this screen instead, and
  // BackHandler never fires. Hold the removal and ask the same question. Android and web keep BackHandler only.
  usePreventRemove(Platform.OS === "ios" && (unsaved || busy), ({ data }) => {
    if (busy) return; // saving: stay until it finishes
    pendingLeave.current = data.action;
    setAsking(true);
  });
  const discard = () => {
    setAsking(false);
    const action = pendingLeave.current;
    pendingLeave.current = null;
    if (action) navigation.dispatch(action);
    else leave();
  };
  const keep = () => {
    pendingLeave.current = null;
    setAsking(false);
  };

  // The phone's back button asks too.
  useEffect(() => {
    if (Platform.OS === "web") return; // no hardware back button in a browser
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      requestClose();
      return true;
    });
    return () => sub.remove();
  }, [requestClose]);

  const setEdits = (change: Partial<Edits>) =>
    cur && patch(cur.key, (it) => ({ ...it, saved: false, edits: { ...it.edits, ...change } }));

  const saveOne = async (it: Item): Promise<string | null> => {
    if (typeof it.master !== "object" || it.master === null || !property) return "generic";
    const body = saveBody(it.master, it);
    let photoId = it.source.kind === "existing" ? it.source.photo.id : uploaded.current.get(it.key);
    if (!photoId && it.source.kind === "new") {
      const blob = await fetch(it.source.uri)
        .then((r) => r.blob())
        .catch(() => null);
      if (!blob) return errorMessage(locale, "network_error");
      const ticket = await withAuth((client) =>
        createUpload({
          client,
          body: {
            purpose: "listing_photo",
            content_type: "image/jpeg",
            size_bytes: blob.size,
            property_id: property.id,
          },
        }),
      );
      if (!ticket?.data)
        return errorMessage(locale, ticket ? problemCode(ticket.error) : "network_error");
      const put = await fetch(ticket.data.url, {
        method: "PUT",
        body: blob,
        headers: ticket.data.headers,
      }).catch(() => null);
      if (!put?.ok) return errorMessage(locale, "network_error");
      const uploadId = ticket.data.upload_id;
      const done = await withAuth((client) =>
        completeUpload({ client, path: { upload_id: uploadId }, body: { label: it.label } }),
      );
      photoId = done?.data?.photo?.id;
      if (!photoId) return errorMessage(locale, done ? problemCode(done.error) : "network_error");
      uploaded.current.set(it.key, photoId);
    }
    if (!photoId) return errorMessage(locale, "generic");
    const id = photoId;
    const r = await withAuth((client) => editPhoto({ client, path: { photo_id: id }, body }));
    if (!r?.data) return errorMessage(locale, r ? problemCode(r.error) : "network_error");
    return null;
  };

  // One Save for every photo with changes.
  const save = async () => {
    if (!items || busy) return;
    setBusy(true);
    const errors = new Map<string, string>();
    for (const it of items.filter(isPending)) {
      const err = await saveOne(it);
      if (err) errors.set(it.key, err);
      else
        patch(it.key, (x) => ({
          ...x,
          saved: true,
          error: null,
          initial: sig(x),
        }));
    }
    setBusy(false);
    if (errors.size === 0) return leave();
    setItems(
      (all) =>
        all && all.map((x) => (errors.has(x.key) ? { ...x, error: errors.get(x.key) ?? null } : x)),
    );
    const firstBad = items.findIndex((x) => errors.has(x.key));
    if (firstBad >= 0) setAt(firstBad);
  };

  if (failed || !items) {
    return (
      <SafeAreaView style={s.screen} edges={["top", "left", "right"]}>
        <View style={s.bar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("pe.close")}
            onPress={() => leave()}
            style={s.back}
          >
            <Txt size="h3">✕</Txt>
          </Pressable>
          <Txt weight="bold" size="h3" accessibilityRole="header" style={s.title}>
            {tr("pe.title")}
          </Txt>
        </View>
        <View style={{ padding: 16 }}>
          <StateView
            state={failed ? "error" : "loading"}
            message={errorMessage(locale, "network_error")}
            onRetry={() => {
              loaded.current = false;
              setFailed(false);
            }}
          />
        </View>
      </SafeAreaView>
    );
  }

  const canSave = items.some(isPending) && !busy;
  const m = cur && typeof cur.master === "object" && cur.master ? cur.master : null;
  const blocked = cur && (cur.master === "old" || cur.master === "later" || cur.master === "error");
  const photo = cur?.source.kind === "existing" ? cur.source.photo : null;
  const notice = reEditNotice(photo);
  const hasWarnings = (() => {
    if (!m || !cur) return false;
    const e = cur.edits;
    const work = workingSize(m, e.rotation, e.straighten);
    const codes = cur.source.kind === "existing" ? (cur.source.photo.edit?.quality ?? []) : [];
    return qualityWarnings(work, cropAt(work, e.zoom, e.cx, e.cy), e, codes).length > 0;
  })();
  const picture = items.map((it) =>
    it.source.kind === "new"
      ? it.source.uri
      : (it.source.photo.thumb_url ?? it.source.photo.url ?? ""),
  );

  return (
    <SafeAreaView style={s.screen} edges={["top", "left", "right", "bottom"]} testID="photo-editor">
      <View style={[s.bar, { justifyContent: "space-between" }]}>
        <Pressable
          testID="pe-close"
          accessibilityRole="button"
          accessibilityLabel={tr("pe.close")}
          onPress={requestClose}
          style={s.back}
        >
          <Txt size="h3">✕</Txt>
        </Pressable>
        <Txt weight="bold" accessibilityRole="header" numberOfLines={1}>
          {tr("pe.count", { n: at + 1, total: items.length })}
        </Txt>
        <Pressable
          testID="pe-save"
          accessibilityRole="button"
          accessibilityLabel={tr("pe.app.save")}
          accessibilityState={{ disabled: !canSave }}
          disabled={!canSave}
          onPress={() => void save()}
          style={{
            minHeight: tokens.touchTarget,
            minWidth: 72,
            paddingHorizontal: 16,
            borderRadius: tokens.radius.chip,
            backgroundColor: color.ink,
            alignItems: "center",
            justifyContent: "center",
            opacity: canSave ? 1 : 0.45,
          }}
        >
          <Txt weight="semibold" tone="onPrimary">
            {busy ? tr("pe.saving") : tr("pe.app.save")}
          </Txt>
        </Pressable>
      </View>

      <View style={{ backgroundColor: color.ink, alignItems: "center", paddingVertical: 12 }}>
        {m && cur ? (
          <Stage key={cur.key} m={m} edits={cur.edits} maxW={screenW - 32} onEdits={setEdits} />
        ) : (
          <View
            style={{
              width: screenW - 32,
              height: (screenW - 32) / PHOTO_RATIO,
              justifyContent: "center",
            }}
          >
            {blocked && photo ? (
              <Image
                source={{ uri: photo.card_url ?? photo.url ?? "" }}
                resizeMode="cover"
                style={{ flex: 1, borderRadius: tokens.radius.control }}
                accessibilityIgnoresInvertColors
              />
            ) : (
              <StateView state="loading" />
            )}
          </View>
        )}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 8, padding: 12 }}
      >
        {items.map((it, i) => (
          <Pressable
            key={it.key}
            testID={`pe-thumb-${i}`}
            accessibilityRole="button"
            accessibilityLabel={tr("pe.count", { n: i + 1, total: items.length })}
            accessibilityState={{ selected: i === at }}
            onPress={() => setAt(i)}
            style={{
              width: 64,
              height: 48,
              borderRadius: tokens.radius.control,
              overflow: "hidden",
              borderWidth: 2,
              borderColor: i === at ? color.ink : color.line,
              backgroundColor: color["surface-subtle"],
            }}
          >
            <Image
              source={{ uri: picture[i] }}
              style={{ flex: 1 }}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
            />
            {(isPending(it) || it.saved) && (
              <View
                style={{
                  position: "absolute",
                  right: 0,
                  bottom: 0,
                  width: 14,
                  height: 14,
                  borderTopLeftRadius: 6,
                  backgroundColor: it.saved ? color.available : color.accent,
                }}
              />
            )}
          </Pressable>
        ))}
      </ScrollView>

      <ScrollView
        style={{ flex: 1, borderTopWidth: 1, borderTopColor: color.line }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        keyboardShouldPersistTaps="handled"
      >
        {notice?.kind === "waiting" && <Note>{tr("pe.waiting")}</Note>}
        {notice?.kind === "rejected" && (
          <Note tone="danger">{tr("pe.reEditRejected", { reason: notice.reason })}</Note>
        )}
        {cur?.error && (
          <Note tone="danger">
            {tr("pe.saveFailed", {
              name: tr("pe.count", { n: at + 1, total: items.length }),
              reason: cur.error,
            })}
          </Note>
        )}
        {blocked && cur ? (
          <Note>
            {tr(notEditableKey(cur.master as "old" | "later" | "error") ?? "pe.notEditable.later")}
          </Note>
        ) : m && cur ? (
          <Panel
            tab={tab}
            item={cur}
            master={m}
            onEdits={setEdits}
            onLabel={(label) => patch(cur.key, (it) => ({ ...it, label, saved: false }))}
            onCover={() => patch(cur.key, (it) => ({ ...it, cover: !it.cover, saved: false }))}
            isCover={!!photo && photo.id === coverId}
          />
        ) : null}
      </ScrollView>

      <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: color.line }}>
        {TABS.map((x) => {
          const on = tab === x.id;
          const warn = x.id === "adjust" && hasWarnings;
          return (
            <Pressable
              key={x.id}
              testID={`pe-tab-${x.id}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={tr(x.label)}
              onPress={() => setTab(x.id)}
              style={{
                flex: 1,
                minHeight: 64,
                alignItems: "center",
                justifyContent: "center",
                gap: 2,
              }}
            >
              <View
                style={{
                  width: 56,
                  height: 30,
                  borderRadius: tokens.radius.chip,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: on ? color["accent-tint"] : "transparent",
                }}
              >
                <Icon
                  name={x.icon}
                  size={22}
                  tint={on ? color["accent-text"] : color["ink-muted"]}
                />
                {warn && (
                  <View
                    style={{
                      position: "absolute",
                      top: 2,
                      right: 8,
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      backgroundColor: color.warn,
                    }}
                  />
                )}
              </View>
              <Txt size="label" weight={on ? "bold" : "medium"} tone={on ? "primary" : "muted"}>
                {tr(x.label)}
              </Txt>
            </Pressable>
          );
        })}
      </View>

      <Modal visible={asking} transparent animationType="fade" onRequestClose={keep}>
        <View
          style={{ flex: 1, backgroundColor: color.scrim, justifyContent: "center", padding: 24 }}
        >
          <View
            testID="pe-discard"
            accessibilityViewIsModal
            style={{
              backgroundColor: color.surface,
              borderRadius: tokens.radius.panel,
              padding: 20,
              gap: 12,
            }}
          >
            <Txt weight="semibold" accessibilityRole="header">
              {tr("pe.discard")}
            </Txt>
            <Button testID="pe-keep" label={tr("pe.app.keep")} onPress={keep} />
            <Button
              testID="pe-discard-yes"
              kind="secondary"
              label={tr("pe.app.discard")}
              onPress={discard}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

/** The photo with the crop frame on top: everything outside the frame is dimmed, and the frame can be dragged. */
function Stage({
  m,
  edits,
  maxW,
  onEdits,
}: {
  m: Master;
  edits: Edits;
  maxW: number;
  onEdits: (e: Partial<Edits>) => void;
}) {
  const work = workingSize(m, edits.rotation, edits.straighten);
  const crop = cropAt(work, edits.zoom, edits.cx, edits.cy);
  // A large fixed 4:3 frame: the photo is magnified and moved behind it, so what you see is what is saved.
  const sw = Math.max(1, maxW);
  const sh = sw / PHOTO_RATIO;
  const layout = previewLayout(m, edits.rotation, edits.straighten, crop, sw);
  const filter = previewFilter(edits.brightness, edits.contrast, edits.autoFix);

  // The responder is made once, so it reads the latest values through a ref (set after each render).
  const [live] = useState(() => ({ current: { edits, sw, work, onEdits } }));
  useEffect(() => {
    // The pan responder is created once and must see the latest props (it is not read while rendering).
    // eslint-disable-next-line react-hooks/immutability
    live.current = { edits, sw, work, onEdits };
  });
  const [pan] = useState(() => {
    let from = { cx: 0, cy: 0 };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        from = { cx: live.current.edits.cx, cy: live.current.edits.cy };
      },
      onPanResponderMove: (_e, g) => {
        const { edits: e, sw: w, work: wk, onEdits: change } = live.current;
        change(panCentre(wk, e.zoom, from, g.dx, g.dy, w));
      },
    });
  });

  const imageStyle = {
    position: "absolute",
    width: layout.width,
    height: layout.height,
    left: layout.left,
    top: layout.top,
    transform: [{ rotate: `${layout.rotate}deg` }],
    filter,
  } as ImageStyle;

  return (
    <View
      testID="pe-stage"
      style={{ width: sw, height: sh, overflow: "hidden", backgroundColor: color.ink }}
    >
      <Image source={{ uri: m.url }} style={imageStyle} accessibilityIgnoresInvertColors />
      <View
        testID="pe-frame"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: sw,
          height: sh,
          borderWidth: 2,
          borderColor: color.surface,
        }}
        {...pan.panHandlers}
      >
        {[1 / 3, 2 / 3].map((k) => (
          <View
            key={`v${k}`}
            pointerEvents="none"
            style={{
              position: "absolute",
              left: `${k * 100}%`,
              top: 0,
              bottom: 0,
              width: 1,
              backgroundColor: color["on-ink-border"],
            }}
          />
        ))}
        {[1 / 3, 2 / 3].map((k) => (
          <View
            key={`h${k}`}
            pointerEvents="none"
            style={{
              position: "absolute",
              top: `${k * 100}%`,
              left: 0,
              right: 0,
              height: 1,
              backgroundColor: color["on-ink-border"],
            }}
          />
        ))}
      </View>
    </View>
  );
}

function Panel({
  tab,
  item,
  master,
  onEdits,
  onLabel,
  onCover,
  isCover,
}: {
  tab: Tab;
  item: Item;
  master: Master;
  onEdits: (e: Partial<Edits>) => void;
  onLabel: (l: Label) => void;
  onCover: () => void;
  isCover: boolean;
}) {
  const { tr } = useLocale();
  const e = item.edits;
  const work = workingSize(master, e.rotation, e.straighten);
  const crop = cropAt(work, e.zoom, e.cx, e.cy);
  const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

  if (tab === "crop")
    return (
      <>
        <Note>{isAutoTallCrop(master, e) ? tr("pe.crop.portrait") : tr("pe.crop.help")}</Note>
        <Slider
          testID="pe-zoom"
          label={tr("pe.zoom")}
          shown={`${Math.round(e.zoom * 100)}%`}
          value={e.zoom}
          min={1}
          max={4}
          step={0.01}
          onChange={(zoom) => onEdits({ zoom })}
        />
        {isSmallCrop(work, crop) && (
          <Txt testID="pe-zoom-warn" size="small" tone="warn" accessibilityRole="alert">
            {tr("pe.warn.small")}
          </Txt>
        )}
        <Slider
          testID="pe-straighten"
          label={tr("pe.straighten")}
          shown={`${e.straighten}°`}
          value={e.straighten}
          min={-STRAIGHTEN_MAX}
          max={STRAIGHTEN_MAX}
          step={0.5}
          onChange={(straighten) => onEdits({ straighten })}
        />
        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
          <Button
            testID="pe-rotate"
            kind="secondary"
            label={tr("pe.rotate")}
            onPress={() => onEdits({ rotation: ((e.rotation + 90) % 360) as Rotation })}
          />
          <Pressable
            testID="pe-reset"
            accessibilityRole="button"
            onPress={() => onEdits(freshEdits(workingSize(master, 0, 0)))}
            style={{
              minHeight: tokens.touchTarget,
              justifyContent: "center",
              paddingHorizontal: 12,
            }}
          >
            <Txt weight="semibold" style={{ textDecorationLine: "underline" }}>
              {tr("pe.reset")}
            </Txt>
          </Pressable>
        </View>
      </>
    );

  if (tab === "adjust") {
    const codes = item.source.kind === "existing" ? (item.source.photo.edit?.quality ?? []) : [];
    const warnings = qualityWarnings(work, crop, e, codes);
    return (
      <>
        {warnings.length > 0 && (
          <View
            accessibilityRole="alert"
            style={{
              backgroundColor: color["warn-bg"],
              borderWidth: 1,
              borderColor: color.warn,
              borderRadius: tokens.radius.control,
              padding: 12,
              gap: 6,
            }}
          >
            {warnings.map((w) => (
              <Txt key={w} size="small" tone="warn">
                {tr(w)}
              </Txt>
            ))}
            <Txt size="small" tone="warn" weight="bold">
              {tr("pe.warn.note")}
            </Txt>
          </View>
        )}
        <Button
          testID="pe-autofix"
          kind={e.autoFix ? "primary" : "secondary"}
          label={tr("pe.autofix")}
          accessibilityLabel={tr("pe.autofix")}
          onPress={() => onEdits({ autoFix: !e.autoFix })}
        />
        <Txt size="small" tone="muted">
          {tr("pe.autofixHelp")}
        </Txt>
        <Slider
          testID="pe-brightness"
          label={tr("pe.brightness")}
          shown={signed(e.brightness)}
          value={e.brightness}
          min={-ADJUST_MAX}
          max={ADJUST_MAX}
          step={1}
          onChange={(brightness) => onEdits({ brightness })}
        />
        <Slider
          testID="pe-contrast"
          label={tr("pe.contrast")}
          shown={signed(e.contrast)}
          value={e.contrast}
          min={-ADJUST_MAX}
          max={ADJUST_MAX}
          step={1}
          onChange={(contrast) => onEdits({ contrast })}
        />
      </>
    );
  }

  return (
    <>
      <Txt weight="semibold" size="small">
        {tr("oc.le.photoLabel")}
      </Txt>
      <View style={s.rowWrap}>
        {LABELS.map((l) => (
          <Chip
            key={l}
            testID={`pe-label-${l}`}
            label={tr(`photo.label.${l}`)}
            selected={item.label === l}
            onPress={() => onLabel(l)}
          />
        ))}
      </View>
      {isCover ? (
        <View
          testID="pe-cover"
          accessible
          accessibilityLabel={tr("pe.coverIs")}
          style={{
            minHeight: tokens.touchTarget,
            borderRadius: tokens.radius.control,
            backgroundColor: color["accent-tint"],
            paddingHorizontal: 16,
            justifyContent: "center",
          }}
        >
          <Txt weight="semibold">{tr("pe.coverIs")}</Txt>
        </View>
      ) : (
        <Button
          testID="pe-cover"
          kind={item.cover ? "primary" : "secondary"}
          label={item.cover ? tr("pe.coverIs") : tr("oc.le.makeCover")}
          onPress={onCover}
        />
      )}
    </>
  );
}
