import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { installKey, NONCE_BYTES, open, queueStore, seal, type Platform } from "@/vault-core";

/**
 * The phone's side of src/vault-core.ts: the key in expo-secure-store ("this device only", so it is never
 * in a backup or moved to another phone), ciphertext in AsyncStorage, and queued CCTV photos encrypted with
 * the same key in the app's own storage. Android auto-backup is off and AsyncStorage is excluded from iCloud
 * backup (app.config.ts).
 */
export const platform: Platform = {
  storage: {
    get: (n) => AsyncStorage.getItem(n),
    set: (n, v) => AsyncStorage.setItem(n, v),
    remove: (n) => AsyncStorage.removeItem(n),
  },
  secrets: {
    get: (n) => SecureStore.getItemAsync(n),
    set: (n, v) =>
      SecureStore.setItemAsync(n, v, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      }),
    remove: (n) => SecureStore.deleteItemAsync(n),
  },
  random: (n) => Crypto.getRandomBytes(n),
  photos: {
    removeFor: (userId) => {
      try {
        const dir = photosOf(userId);
        if (dir.exists) dir.delete();
      } catch {
        /* nothing there */
      }
    },
  },
};

export const queue = queueStore(platform);

const PHOTO_AAD = "nivasgo.queued-photo";
const PHOTOS = () => new Directory(Paths.document, "queued-photos");
/** One folder per account, so an account's photos can be removed with its queue. */
function photosOf(userId: string) {
  return new Directory(PHOTOS(), userId.replace(/[^0-9a-f-]/gi, ""));
}

/** Keeps an encrypted copy of a photo for a queued CCTV check; returns where it is and its real size. */
export async function sealPhoto(
  sourceUri: string,
  userId: string,
): Promise<{ uri: string; size: number }> {
  const plain = await new File(sourceUri).bytes();
  const key = await installKey(platform);
  const dir = photosOf(userId);
  if (!dir.exists) dir.create({ intermediates: true });
  const target = new File(dir, `${Crypto.randomUUID()}.bin`);
  target.create();
  await target.write(seal(plain, key, platform.random(NONCE_BYTES), PHOTO_AAD));
  return { uri: target.uri, size: plain.length };
}

/** A short-lived plain copy (in the cache) to upload; the caller deletes it right after. */
export async function openPhoto(sealedUri: string): Promise<File> {
  const plain = open(await new File(sealedUri).bytes(), await installKey(platform), PHOTO_AAD);
  const temp = new File(Paths.cache, `${Crypto.randomUUID()}.jpg`);
  temp.create();
  await temp.write(plain);
  return temp;
}

export function deleteFile(uri: string) {
  try {
    new File(uri).delete();
  } catch {
    /* already gone */
  }
}

/** Removes every queued photo (any account): used when a session ends. */
export function deleteAllPhotos() {
  try {
    const dir = PHOTOS();
    if (dir.exists) dir.delete();
  } catch {
    /* nothing there */
  }
}
