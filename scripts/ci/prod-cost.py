"""Monthly cost of what a `terraform plan` of envs/prod creates (infra.yml plan-prod).

    python3 scripts/ci/prod-cost.py plan.json      # plan.json = terraform show -json <plan file>

Prices come from the AWS Price List API (on-demand, the region of the plan) for the parts that cost money every
month: the instance, its gp3 disk, the public IPv4 address and the daily snapshots. The small usage-based parts
(S3, CloudFront, logs, SES, alarms) are fixed estimates for NivasGo's launch volume, marked as such. Prints a
markdown table (also written to the job summary). USD before 18% GST. Reads no secrets; prints no addresses.
"""

from __future__ import annotations

import json
import subprocess
import sys
from collections import Counter

HOURS = 730  # AWS's month
IPV4_HOUR = 0.005  # public IPv4, every region (AWS, Feb 2024)
SNAPSHOT_GB = 10  # changed data kept across 7 daily snapshots of a mostly idle 30 GB disk (estimate)
# Usage-based parts at launch volume (estimates, USD a month): S3 storage + requests, CloudFront (free tier),
# CloudWatch Logs ingestion/storage for 180 days, SES (under 3,000 mails), alarms within the free 10.
USAGE = {
    "S3 (media, docs, backups: a few GB)": 0.40,
    "CloudFront (media; inside the free tier)": 0.00,
    "CloudWatch Logs (about 0.5 GB a month, kept 180 days)": 0.60,
    "SES (under 3,000 e-mails)": 0.30,
    "Alarms and Route 53 records (free tier / existing zone)": 0.00,
}


def price(service: str, filters: dict[str, str], usage_suffix: str = "") -> float:
    """The on-demand USD price of the one product matching `filters` in an AWS Region (no Local Zones, Outposts or
    Wavelength); `usage_suffix` picks the exact usage type (e.g. "EBS:VolumeUsage.gp3", not IOPS or archive)."""
    filters = {"locationType": "AWS Region", **filters}
    args = ["aws", "pricing", "get-products", "--region", "us-east-1", "--service-code", service, "--output", "json",
            "--filters"]
    args += [f"Type=TERM_MATCH,Field={k},Value={v}" for k, v in filters.items()]
    out = json.loads(subprocess.run(args, check=True, capture_output=True, text=True).stdout)
    for raw in out.get("PriceList", []):
        item = json.loads(raw)
        if usage_suffix and not item["product"]["attributes"].get("usagetype", "").endswith(usage_suffix):
            continue
        for term in item.get("terms", {}).get("OnDemand", {}).values():
            for dim in term["priceDimensions"].values():
                usd = float(dim["pricePerUnit"].get("USD", "0"))
                if usd > 0:
                    return usd
    raise SystemExit(f"no on-demand price for {service} {filters}")


def main(path: str) -> None:
    plan = json.load(open(path, encoding="utf-8"))
    creates = [c for c in plan.get("resource_changes", []) if "create" in c["change"]["actions"]]
    by_type = Counter(c["type"] for c in creates)
    region = plan.get("variables", {}).get("region", {}).get("value", "ap-south-2")
    instance = next((c["change"]["after"] for c in creates if c["type"] == "aws_instance"), None)
    itype = instance["instance_type"] if instance else plan["variables"]["instance_type"]["value"]
    disk_gb = (instance or {}).get("root_block_device", [{}])[0].get("volume_size") or \
        plan["variables"]["root_volume_gb"]["value"]
    credits = ((instance or {}).get("credit_specification") or [{}])[0].get("cpu_credits", "?")
    snapshots = by_type.get("aws_dlm_lifecycle_policy", 0) > 0

    hourly = price("AmazonEC2", {"regionCode": region, "instanceType": itype, "operatingSystem": "Linux",
                                 "tenancy": "Shared", "preInstalledSw": "NA", "capacitystatus": "Used"},
                   f"BoxUsage:{itype}")
    gp3 = price("AmazonEC2", {"regionCode": region, "volumeApiName": "gp3", "productFamily": "Storage"},
                "EBS:VolumeUsage.gp3")
    snap = price("AmazonEC2", {"regionCode": region, "productFamily": "Storage Snapshot"}, "EBS:SnapshotUsage")

    rows = [
        (f"EC2 {itype} on demand, {credits} CPU credits ({hourly:.4f}/h)", hourly * HOURS),
        (f"gp3 disk {disk_gb} GB ({gp3:.4f}/GB)", gp3 * disk_gb),
        ("Public IPv4 address (Elastic IP)", IPV4_HOUR * HOURS),
    ]
    if snapshots:
        rows.append((f"Daily snapshots, 7 kept (~{SNAPSHOT_GB} GB changed, {snap:.3f}/GB)", snap * SNAPSHOT_GB))
    rows += [(f"{k} (estimate)", v) for k, v in USAGE.items()]
    total = sum(v for _, v in rows)

    print(f"### PROD monthly cost ({region}, USD before 18% GST)\n")
    print("| Part | USD a month |\n| --- | ---: |")
    for name, usd in rows:
        print(f"| {name} | {usd:.2f} |")
    print(f"| **PROD total** | **{total:.2f}** |\n")
    print(f"Resources to create: {len(creates)} ("
          + ", ".join(f"{n} {t.removeprefix('aws_')}" for t, n in sorted(by_type.items())) + ")")


if __name__ == "__main__":
    main(sys.argv[1])
