# TypeScript Exam Extraction

This project is an automated pipeline designed to extract exam questions, options, answers, and explanations from PDF files into a SQLite database. It leverages Google's Gemini AI (Flash 2.5) to intelligently identify exam structures, topics, and question content.

## Features

- **High-Speed Parallel Extraction**: Processes multiple files and topics concurrently (configurable via `.env`).
- **Two-Step Extraction**: 
  - **Step 1**: Analyzes PDF structure to detect exams, topics, and page ranges.
  - **Step 2**: Extracts detailed question content based on the detected structure.
- **Topic-Aware**: Can map questions to specific units or topics within a large PDF.
- **Answer Key Support**: Handles exams with inline answers or separate answer key pages.
- **Unified Backup System**: Saves JSON backups for both structure and content, allowing offline restoration.
- **Resumable**: Tracks progress in the database to allow stopping and resuming without duplication.

## Prerequisites

- Node.js (v18+)
- A valid `GEMINI_API_KEY`

## Installation

1. Navigate to the project directory:
   ```bash
   cd ts_extraction
   ```
2. Install dependencies:
   ```bash
   npm install
   ```

## Configuration

Create a `.env` file in the root directory:

```env
PDF_SOURCE_DIR="path/to/your/pdf/folder"
GEMINI_API_KEY="your_api_key_here"
DB_PATH="path/to/questions.db"
CONCURRENCY_LIMIT=10
```

- `CONCURRENCY_LIMIT`: Number of concurrent files/topics to process (Default: 10).

## Usage

### Run Full Extraction (Recommended)
To run the complete workflow (Structure Detection + Content Extraction):
```bash
npm run coordinate
```
This command executes the orchestrator script (`src/extract_no_models.ts`), which automatically finds new files, detects their structure, and then extracts questions in parallel.

### Restoration from Backups
If you have JSON backups and want to populate the database without re-running AI:
```bash
npx ts-node src/ingest_backups.ts
```

## Project Structure

- `src/extract_no_models.ts`: Main orchestrator script (Parallel Batch Processing).
- `src/extract_structure.ts`: Step 1 logic (detects exams/topics).
- `src/extract_inline_content.ts`: Step 2 logic (extracts Q&A pairs).
- `src/ingest_backups.ts`: Utility to restore DB from JSON backups.
- `src/prompts.ts`: AI prompts used for identifying pages and extracting JSON.
- `src/db.ts`: Database connection and helper functions.
- `json_backup/`: Stores raw JSON responses (Step 2 content).
