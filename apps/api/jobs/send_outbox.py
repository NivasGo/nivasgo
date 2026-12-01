"""Outbox worker. With WA_PHONE_NUMBER_ID + WA_ACCESS_TOKEN set it sends via the Cloud API,
otherwise it logs messages (local/dev). Run every few seconds (systemd timer, cron, or a loop)."""
import logging
import os
import time

import psycopg
from psycopg.rows import dict_row

from app.config import settings
from app.whatsapp.outbox import CloudApiSender, LogSender, drain


def main(loop: bool = False) -> None:
    logging.basicConfig(level=logging.INFO)
    pid, token = os.getenv("WA_PHONE_NUMBER_ID"), os.getenv("WA_ACCESS_TOKEN")
    sender = CloudApiSender(pid, token) if pid and token else LogSender()
    while True:
        with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
            sent = drain(conn, sender)
        if not loop:
            print("sent", sent)
            return
        time.sleep(3 if sent == 0 else 0)


if __name__ == "__main__":
    main(loop=os.getenv("LOOP") == "1")
