---
name: Exam Extraction Logic
description: Tools and logic for extracting exam questions from PDF files into a SQLite database.
---

# Exam Extraction Skill

This skill provides a set of TypeScript tools to automate the extraction of exam content from PDF files. It detects exam structures (questions, topics) and extracts them into a structured database.

## Capabilities

1.  **Structure Detection (Step 1)**: Identifies exams, topics/units, and page ranges in a PDF.
2.  **Content Extraction (Step 2)**: Extracts questions, options, answers, and explanations.
3.  **Unified Backup**: Saves and restores data from JSON to prevent data loss.

## Key Scripts

- **`npm run coordinate`**: Runs the full extraction pipeline (Parallel Batch Mode).
- **`npx ts-node src/ingest_backups.ts`**: Restores the database from JSON backups.
- **`npm run step1`**: Runs only structure detection.
- **`npm run step2`**: Runs only content extraction (requires Step 1 to be done).

## Environment Variables

- `PDF_SOURCE_DIR`: Directory containing source PDFs.
- `GEMINI_API_KEY`: Google Gemini API Key.
- `DB_PATH`: Path to the SQLite database.
- `CONCURRENCY_LIMIT`: Number of parallel files/topics to process.

## Usage Guide

1.  Ensure `.env` is configured.
2.  Run `npm run coordinate` to start processing.
3.  Monitor `outputlogs HARBY ALL.txt` for progress.
