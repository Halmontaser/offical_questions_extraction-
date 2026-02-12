# Optimization Plan: High-Speed Extraction

## Goal
Reduce extraction time to < 2 hours by parallelizing API requests and file processing.

## 1. Parallelize Step 1 (`extract_structure.ts`)
- **Current**: Sequential `for (const file of files) await processFile(file)`.
- **Proposed**: Use a concurrency limit (e.g., `p-limit` style) to process `N` files at once.
- **Target Concurrency**: 5-10 concurrent files (Gemini 2.5 Flash has high limits).
- **Implementation**:
    - Create a simple `pLimit` helper (avoiding extra deps if possible, or just use a counter).
    - Logic:
      ```typescript
      const limit = pLimit(10);
      const tasks = files.map(file => limit(() => processFile(file)));
      await Promise.all(tasks);
      ```

## 2. Parallelize Step 2 (`extract_inline_content.ts`)
- **Current**: Sequential processing of exams, then sequential processing of topics.
- **Proposed**:
    - Process **topics** within an exam in parallel.
    - Process **exams** (if multiple per file) in parallel.
- **Target Concurrency**: 10-20 concurrent topic extractions.
- **Implementation**:
    - Modify `processSourceNoModels` to gather all "Topic Extraction Tasks" first.
    - Execute tasks with concurrency limit.

## 3. Configuration
- Add `CONCURRENCY_LIMIT` to `.env`.
- Default to `5` for safety, user can increase to `20`.

## 4. Risks & Mitigation
- **Rate Limits**: Handle `429` errors with exponential backoff (already partially implemented, will verify).
- **Database Locks**: SQLite handles concurrent writes but busy timeouts might occur. Ensure `db.run` has a retry wrapper or use a single connection with serialized writes if strict.
    - *Correction*: `sqlite3` in Node is efficiently serialized by the library usually, but strict concurrency might cause `SQLITE_BUSY`.
    - *Mitigation*: Enable WAL mode (`PRAGMA journal_mode = WAL;`) in `db.ts` to allow better concurrency.

## Verification
- Run with subset of files to verify speedup.
- Check DB integrity.
