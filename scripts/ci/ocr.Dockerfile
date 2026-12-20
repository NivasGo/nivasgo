# OCR for scripts/ci/check-doc-images.mjs on machines without tesseract (the pre-commit hook on Windows).
# Same packages as the CI step: tesseract-ocr and python3-pil. Runs with --network=none on a temp copy of the images.
FROM debian:bookworm-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends tesseract-ocr python3-pil \
  && rm -rf /var/lib/apt/lists/*
