# Extraction Refinement Walkthrough

## Overview
We have refined the extraction process to support intricate topic-based mapping for exams without separate models. This ensures that questions are correctly grouped by topic and that any topic-specific answer pages are captured.

## Key Changes

### 1. Database Schema Update
- **`exam_topics` Table**: Added `answers_page_start` and `answers_page_end` columns.
    - This allows each topic to have its own specific range for answers, accommodating exams where answers are placed at the end of each unit/topic.
    - Updated `extract_structure.ts` to populate these fields during Step 1.

### 2. Prompt Enhancement
- **`PAGE_DETECT_PROMPT`**: Updated to explicitly request:
    - `questions_page_start` and `questions_page_end` per topic.
    - `answers_page_start` and `answers_page_end` per topic.
    - This ensures the AI looks for topic-specific answer keys (e.g., "Answers for Unit 1" at the end of the unit).

### 3. Extraction Orchestration (Interleaved)
- **Unified Flow**: The `extract_no_models.ts` script now interleaves Step 1 and Step 2.
    - **Per-File Processing**: For each PDF, it first detects the structure (Step 1) and *immediately* proceeds to extract content (Step 2).
    - **Immediate Feedback**: You will see specific questions being saved to the database right after each file's structure is detected, rather than waiting for all files to be scanned.
- **Integration**: `npm run coordinate` triggers this optimized flow.

## Configuration
You can now configure the PDF source directory and API key without modifying the code.
Edit the `.env` file located in `ts_extraction/` with your desired paths:

```bash
PDF_SOURCE_DIR="e:/Books/output/question bank/extraciton task grade 9"
GEMINI_API_KEY="AIzaSyBpVlvdPf8khmnsllOTsklnM7jowzYdXjI"
DB_PATH="e:/Books/output/question bank/questions_grade9.db"
```

## How to Run
To run the refined extraction workflow:

```bash
cd "e:\Books\output\question bank\ts_extraction"
npm run coordinate
```

This command executes the `extract_no_models.ts` script using `ts-node`, automating the detection and extraction process for all compatible PDFs.
