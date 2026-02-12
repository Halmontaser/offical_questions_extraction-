# Task: Enhancement for Exams without Models

## Goal
Enhance the extraction workflow to utilize "Answer Modes" (Inline vs. Separate Page).

## Tasks
- [x] Research current extraction logic [/]
- [x] Update Schema:
    - [x] Add `answer_mode` to `exams` table
    - [x] Create `exam_topics` table
    - [x] Add `questions_page_start/end` to `exam_topics` matching `models` table structure.
    - [x] Add `answers_page_start/end` to `exam_topics` for separate answer pages per topic.
- [x] Create/Update TS Files:
    - [x] `ts_extraction/src/prompts.ts` (Updated to request specific page ranges per topic)
    - [x] `ts_extraction/src/extract_structure.ts` (Detect Mode/Topics)
    - [x] `ts_extraction/src/extract_inline_content.ts` (Inline/Topic Extraction)
    - [x] `ts_extraction/src/extract_no_models.ts` (Orchestrator)
- [x] Integrate with `npm run coordinate` command.
- [x] Verify the new workflow (Testing Exam ID 42)
- [x] Create a walkthrough for the user
- [x] Configure PDF source path via `.env` file.
- [x] Debug Step 1 "view only" issue (Fix JSON parsing logic).
- [x] Implement JSON Backup for Step 1 and Step 2 (unified ingestion).
- [x] Refine Step 2 Prompts:
    - [x] Create `SEPARATE_QA_PROMPT` for exams with separate answer pages.
    - [x] Refine `INLINE_QA_PROMPT` to focus strictly on inline markings.
- [x] Update Step 2 Logic (`extract_inline_content.ts`):
    - [x] Dynamically select prompt based on `answer_mode` (or presence of answer chunk).
    - [x] Allow processing of exams with `has_models=1` if topics/ranges are detected.
- [x] Optimize Performance (Target < 2 hours):
    - [x] Parallelize Step 1 (`extract_structure.ts`) file processing.
    - [x] Parallelize Step 2 (`extract_inline_content.ts`) topic extraction.
    - [x] Increase concurrency settings in `.env`.

# Task: Export to GitHub
- [x] Verify Project Structure (`ts_extraction`)
    - [x] Check/Create `.gitignore` (Exclude `.env`, `node_modules`, `json_backup`, `*.db`).
    - [x] Clean up temp files.
    - [x] Verify `README.md` documentation.
- [ ] Initialize Git Repository
    - [x] `git init` in `ts_extraction`.
    - [x] Create initial commit.
- [ ] Provide Push Instructions
