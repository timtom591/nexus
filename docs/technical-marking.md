# How technical and case-study answers are marked

Added in v7.0. Code: `server/scoring/technical.js`. Tests: `test/technical.test.js`.

A technical question asks the student to explain a concept, or to use a case study they have studied. It is marked on a different scheme from interview stories, because a good technical answer is not a STAR story.

## The scheme (100 points)

| Part | Points | What earns the marks |
|---|---|---|
| Knowledge and accuracy | 30 | Accuracy (18): the facts, figures and definitions are right as far as they can be checked. Correct use of terms (12): the subject's own terms, used correctly. |
| Application to the case | 25 | Specific detail (13): names, dates, figures or events that belong to this case. Detail used, not just named (12): each detail supports a point that answers the question. |
| Analysis and judgement | 30 | Reasoning (12): chains of cause and consequence. Judgement (10): a conclusion that weighs more than one side or states its limits. Answers what was asked (8). |
| Fluency | 15 | Computed in code from the recording, the same as for interview answers. |

Every mark comes with a quote from the student's own answer, as in the rest of the app. A quote that is not in the transcript halves that mark.

## Where the scheme comes from

It follows how exam boards and professional bodies mark case-study answers. The research was a short web search on 12 Nov 2026, not a study.

- **Four things are marked separately.** Pearson Edexcel business mark schemes split each question across knowledge, application, analysis and evaluation, and OCR tells markers to judge each one on its own, so an answer can be strong on knowledge and weak on evaluation. The three marked parts here are those four, with analysis and evaluation joined because a two-minute spoken answer has little room for both.
- **Generic answers lose the most marks.** Examiner reports from ACCA, BCS and ICAEW all say that answers which could be about any organisation score poorly, and that the best answers use the case's own facts and figures. That is why "specific detail" carries 13 points and the prompt asks of each point: could this be said about any organisation?
- **Naming the case is not enough.** The same reports say details must be used to make a point. That is the "detail used, not just named" mark.
- **A definition is not analysis.** Reports criticise answers that restate textbook definitions instead of applying them. The prompt says so, and reasoning marks need a chain of cause and consequence.
- **Evaluation needs balance.** A Pearson exemplar kept a one-sided answer out of the top level. The judgement mark asks for more than one side, or stated limits and assumptions.
- **For spoken technical answers,** interview guides advise a clear order, stated assumptions and about 60 to 90 seconds. Those guides are commercial coaching sites, not employers' marking rules, so they shaped the tips and the default timings, not the points.

## How accuracy is checked, and what it cannot do

The AI cannot see the student's case study, lecture notes or textbook. Pretending it can would be the most misleading thing this feature could do. So:

- **With notes.** The student can paste their own notes (up to 4,000 characters). Each checkable statement in the answer is then compared with those notes and nothing else. The verdicts are "Matches your notes", "Differs from your notes" and "Not in your notes". One statement that differs caps the accuracy mark at 70% of its points; two or more cap it at 40%.
- **Without notes.** Statements are compared with the AI's general knowledge. The only verdicts allowed are "Looks right" and "Check this". The code throws away any other verdict, so the report can never say a statement is wrong on the AI's say-so.
- The report always says which of the two was used.

### What it cannot do

- It cannot tell whether the student's notes are right. If the notes are wrong, an answer that repeats them "matches".
- Without notes it can be wrong, especially on obscure cases, recent events and numbers that change.
- It does not know what a particular examiner or interviewer wants, or the mark scheme of any real exam.
- The marks are practice feedback. They are not a prediction of an exam or interview result.
- None of this has been run with a real AI key yet. In demo mode the marks are a fixed sample.

## Safety

The case study name, the notes and a typed question are all text the student controls, so they are treated like the transcript: capped in length, refused before any paid call if they read like instructions to the marker, and labelled as untrusted data in the prompt. Marker text typed into the notes cannot close the notes block early.

## Sources

These came from web search results. The points above are taken from the search summaries of these pages; the documents were not read in full, so check the originals before quoting them.

- Pearson Edexcel AS Business mark scheme, showing marks split by knowledge, application, analysis and evaluation: https://qualifications.pearson.com/content/dam/pdf/A-Level/Business/2015/Exam-materials/8bs0-01-rms-20220818.pdf
- Pearson Edexcel A level Business marking exemplars: https://qualifications.pearson.com/content/dam/pdf/A%20Level/Business%20Studies/2015/teaching-and-learning-materials/pearsonedexcel-alevel-business-2023-markgridexemplars-paper1.pdf
- OCR, help for teachers marking A and AS level Economics: https://ocr-live-prd95.cambridgeassessment.org.uk/blog/help-for-teachers-marking-a-and-as-level-economics
- ACCA Strategic Business Leader examiner's report, March/June 2025: https://www.accaglobal.com/content/dam/acca/global/PDF-students/acca/SBL/MJ25%20SBL%20examiner%27s%20report.pdf
- BCS HEQ Diploma, Systems Analysis and Design examiner report, April 2026: https://www.bcs.org/media/sqnaimjl/heq-diploma-systems-analysis-design-april-2026-examiiner-report.pdf
- ICAEW Level 7 examiners' report, July 2025: https://www.icaew.com/-/media/corporate/files/learning-and-development/apprenticeships/2025/level-7-examiners-report-july-2025.ashx
- Interview coaching on spoken technical answers (weaker evidence): https://www.wallstreetprep.com/knowledge/dcf-model-interview-questions
