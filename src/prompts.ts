
export const METADATA_PROMPT = `
Analyze the FIRST few pages of this document.
Extract the Global Exam Metadata:
{
  "academic_year": "e.g., 2024-2025",
  "subject": "e.g., Biology",
  "session": "e.g., First Session",
  "has_models": boolean (True if there are multiple versions/models of the exam in this file),
  "num_exams": integer (usually 1, unless multiple years/subjects are merged)
}
Return JSON only.
`;

export const PAGE_DETECT_PROMPT = (num_exams: number, total_pages: number, has_models: boolean) => `
Analyze this PDF file. It contains ${num_exams} exam(s). Total pages: ${total_pages}.
${has_models ? "This file is reported to have multiple models/versions of the exam." : "This file DOES NOT have multiple models. You MUST identify the distinct TOPICS (Units/Chapters) and their page ranges."}

Your task is to identify the STRUCTURE for EACH exam:
1. **Answer Mode**: Are answers on a separate page ("separate_page") or inline/highlighted in the questions ("inline")?
2. **Topics/Units**: Identify detecting distinct topic sections (Units). For EACH topic, you MUST identify the exact **PAGE RANGE** where its questions are located.

Return ONLY a valid JSON object with this exact structure:
{
    "exams": [
        {
            "exam_name": "Full description of the exam",
            "subject": "Detailed subject",
            "academic_year": "YYYY-YYYY",
            "questions_page_start": 1,
            "questions_page_end": 10,
            "answers_page_start": 11, // null if inline
            "answers_page_end": 12,   // null if inline
            "answer_mode": "separate_page" | "inline",
            "has_models": ${has_models},
            "topics": [
                { 
                    "topic": "Unit 1: Algebra", 
                    "start_q": 1, 
                    "end_q": 10, 
                    "questions_page_start": 1, 
                    "questions_page_end": 5,
                    "answers_page_start": 6, // Optional: if answers are separate
                    "answers_page_end": 6    // Optional
                },
                { 
                    "topic": "Unit 2: Geometry", 
                    "start_q": 11, 
                    "end_q": 20, 
                    "questions_page_start": 7, 
                    "questions_page_end": 10,
                    "answers_page_start": null,
                    "answers_page_end": null
                }
            ],
            "models": [] // Only if has_models is true and you detect full exam variations
        }
    ]
}

Instructions:
1. **Topic-to-Page Mapping**: This is critical. For every "Unit", "Section", or "Part" you find, specify the exact \`questions_page_start\` and \`questions_page_end\`.
2. **Inline vs Separate**:
   - If answers are in a table at the end -> "separate_page".
   - If answers are marked IN the questions -> "inline".
3. **Accuracy**: Ensure page numbers are actual physical pages references in the PDF (1-indexed).

Return valid JSON only.
`;

export const INLINE_QA_PROMPT = (subject: string, year: string, topicContext: string | null) => `
You are extracting questions and **INLINE ANSWERS** from an exam paper.
Context: ${subject} exam, ${year}.
${topicContext ? `Detected Topics for this exam: ${topicContext}` : ''}

Extract ALL questions from the provided pages. Group them into sections based on the topics identified.

Return JSON:
{
  "sections": [
    {
      "section_name": "e.g., Algebra",
      "sub_subject": "Matching one of the detected topics above",
      "instruction_text": "Any header text for this section",
      "questions": [
        {
          "question_number": "1",
          "question_text": "The complete question text",
          "options": ["A) ...", "B) ...", "C) ...", "D) ..."],
          "solution": "The content of the correct option (e.g., 'A) ...')",
          "explanation": "Why this is the answer (if stated, otherwise null)",
          "question_type": "mcq"
        }
      ]
    }
  ]
}

CRITICAL RULES:
1. **Answer Detection**: The correct answer is visually marked in the source (Bold, Italic, Underlined, Colored, or Checkmarked).
2. **Topic Mapping**: Use the "Detected Topics" list provided above to categorize each question. If a question doesn't fit a listed topic, use a descriptive sub_subject.
3. **Math**: Use LaTeX for formulas ($...$).
4. **Arabic**: Preserve right-to-left text.
5. Extract ALL questions in these pages.
`;

export const SEPARATE_ANSWER_KEY_PROMPT = (subject: string, year: string, topicContext: string | null) => `
You are extracting questions and matching them with their **SEPARATE ANSWER KEY** from two attached PDF parts.
Context: ${subject} exam, ${year}.
${topicContext ? `Detected Topics for this exam: ${topicContext}` : ''}

**Input Files**:
1. **Questions File**: Contains the exam questions.
2. **Answers File**: Contains the answer key table (e.g., 1-A, 2-C, 3-B...).

Your Task:
Extract ALL questions from the Questions/First PDF part. For EACH question, look up its correct answer in the Answers/Second PDF part.

Return JSON:
{
  "sections": [
    {
      "section_name": "e.g., Algebra",
      "sub_subject": "Matching topic",
      "instruction_text": "Section header",
      "questions": [
        {
          "question_number": "1",
          "question_text": "Complete text...",
          "options": ["A) ...", "B) ..."],
          "solution": "The content of the correct option FOUND IN THE ANSWER KEY (e.g., if Key says 1-A, put the content of A here)",
          "explanation": "Any explanation found in the answer key (optional)",
          "question_type": "mcq"
        }
      ]
    }
  ]
}

CRITICAL RULES:
1. **Mapping**: Ensure Question Numbers match exactly with the Answer Key.
2. **Solution Content**: Do NOT just put "A" or "B". You MUST include the actual text content of the selected option.
3. **Topic Mapping**: Use the detected topics list to group questions.
`;
