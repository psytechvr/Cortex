# Current State - Features to Preserve

## Review Submission Modal (ReviewerView.tsx)

### Identity Verification Section
- **Screenshot Comparison Display** (lines ~1203-1273):
  - Shows face comparison results with certainty percentage
  - Displays comparison type (countdown_vs_1minute or countdown_vs_2minute)
  - Shows model used and timestamp
  - Color-coded certainty (green >=70%, yellow >=50%, red <50%)
  - Displays all three screenshots in a grid:
    - Countdown Screenshot
    - 1-Minute Screenshot
    - 2-Minute Screenshot

### Photo ID Verification
- Shows extracted name, first name, last name
- Shows match status (matches, doesn't match, or null if names not provided)

### Score Display
- Fixed to handle score of 0 correctly (distinguishing from null/undefined)
- Shows AI suggested scores when different from actual score

### Status Display
- Shows "AI Graded", "Auto-Graded", "To Review", "Reviewed" with distinct colors

## Server Routes (server/routes.ts)

### Submission Status Logic
- Determines status as: "ai_graded", "auto_graded", "reviewed", or "to_review"
- Checks for AI-graded blocks, auto-graded blocks, and manually graded blocks
- Sets final status based on how blocks were graded

### Auto-Grading for Multiple Choice
- Auto-grades multiple-choice and multi-select blocks
- Awards points when correct answer is selected
- Saves scores to block responses

### Identity Verification
- Compares countdown vs 1-minute screenshot (priority)
- Falls back to countdown vs 2-minute if 1-minute not available
- Extracts name from Photo ID with multi-language support
- Handles name permutations (last name first, missing middle names)

### Screenshot Comparison
- Uses vision model to compare faces
- Stores certainty percentage, model, timestamp, comparison type
- Saves to identityVerification.screenshotComparison

## Storage (server/storage.ts)

### getSubmissions Method
- Includes all submission fields:
  - integrityViolations
  - systemInfo
  - faceEmbedding
  - countdownScreenshot
  - oneMinuteScreenshot
  - twoMinuteScreenshot
  - photoIdScreenshot
  - identityVerification

## SubmissionsTable.tsx

### Status Display
- Shows "AI Graded", "Auto-Graded", "To Review", "Reviewed" with colors

### Violations Count
- Includes photoIdMismatch in violations count
- Shows total violations in table

## AssessmentTaker.tsx

### Screenshot Capture
- Captures countdown screenshot during liveness check
- Captures 1-minute screenshot 1 minute after assessment starts
- Captures 2-minute screenshot 2 minutes after assessment starts
- Robust retry logic for screenshot capture
- Saves all screenshots to submission

### Liveness Max Attempts
- Default set to 5 attempts (was 3)

## Platform Settings

### Vision Model
- visionModel field in llmConfig
- Should be included in GET and PUT responses
- Used for screenshot comparison and Photo ID extraction

### System Prompts
- systemPrompts field in platformSettings (JSON object)
- Contains 5 configurable prompts:
  - assessmentGeneration: Prompt for AI assessment generation
  - mediaResponseReview: Prompt for reviewing audio/video responses
  - aiReviewSystem: System message for AI review service
  - videoAnalysis: Prompt for video analysis service
  - assessmentGenerationSystem: System message for assessment generation
- Prompts are stored as plain text (not encrypted)
- AI services use stored prompts with fallback to hardcoded defaults
- Placeholder replacement supported in assessmentGeneration prompt (e.g., {jobRole}, {skills})
- Edit mode in UI: prompts are read-only until edit icon is clicked

