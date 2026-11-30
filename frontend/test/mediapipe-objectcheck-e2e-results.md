# EduFlow object-check E2E evidence

Date: 2026-11-28

## Test boundary

- Source was a generated canvas captured as synthetic video. This was not a physical webcam and contained no student or real-person data.
- All requests went to the local EduFlow backend and the isolated Docker PostgreSQL test database (`127.0.0.1:5432/neondb`, container address `172.17.0.2/32`). No Neon or production database was used.
- Gemini calls were real Gemini 3.6 Flash requests. They were capped at three requests for this MediaPipe frame.

## Detection, queue, and crop reconciliation

- MediaPipe EfficientDet-Lite0 returned 1,824 detections: 1,746 valid boxes and 78 invalid boxes.
- The production bounded queue accepted all 1,746 valid boxes with concurrency 3 and capacity 6. Peak outstanding work was 6, peak blocked producers was 1, and there were 0 rejected boxes or queue errors.
- Crop attempts accounted for all 1,746 valid boxes: 1,599 succeeded and 147 failed with explicit crop reasons. Every valid box had a terminal local trace keyed by frame ID and detection index.
- Three successful crops were submitted to Gemini. The remaining 1,596 successful crops were explicitly marked `crop_succeeded_not_submitted_by_test_batch_cap`; they were not silently discarded or represented as backend events.

## Bounded real Gemini batch

Frame ID: `f60d36c6-268f-4fd1-b059-5119267f51fd`  
Frame size: 640 × 480  
Frame detections / queued: 1,824 / 3

| Detection index | Detector label | Bbox `[x,y,w,h]` | Event ID | Gemini result | Stored status |
| ---: | --- | --- | --- | --- | --- |
| 22 | person | `[0,0,554,480]` | `e4b93be4-47bd-4945-9980-e447ebdcc47f` | PHONE, 0.95 | complete; evidence retained; PENDING_REVIEW |
| 43 | tv | `[0,0,640,258]` | `2b9d7273-db08-4fab-8e1a-5d92d623ad8f` | PHONE, 0.95 | complete; evidence retained; PENDING_REVIEW |
| 109 | person | `[298,18,332,313]` | `eafb0cb5-5455-4594-a899-35a0c60f3958` | PHONE, 0.95 | complete; evidence retained; PENDING_REVIEW |

For each row, the backend returned HTTP 202, the persisted test DB row reached `complete`, and the Teacher Monitor API returned HTTP 200 with matching `eventId`, `frameId`, and `detectionIndex`. The detector labels differ from Gemini's PHONE result because the generated phone illustration occupies large portions of the synthetic frame; this is synthetic test data, not a claim about a real room.

## Teacher Monitor UI

The actual `/teacher/exam-monitor` page was opened in a separate in-app browser session and the room/session detail panel rendered the batch frame totals and all three new events. The displayed values matched the DB query: frame ID, detection indices 22/43/109, detector boxes, Gemini PHONE/95%, and pending-review status.

During this check, the UI's strict event validator exposed a response-shape bug: the service selected no `error_code`, so JSON omitted `errorCode` and the UI rejected the event list. The query now selects `e.error_code` and returns `null` when absent. A regression test covers this contract.

The local test room fixture also initially lacked `id` in its JSON payload, which made the room-list UI reject it. Only that isolated test fixture was corrected; no application room data or production database was changed.

## Verification

- Frontend queue/recovery/object detection tests: 17/17 passed. This includes large-batch backpressure with no dropped admitted tasks, explicit overflow/cancellation, pause/stop behavior, and crop-failure reporting.
- Backend object-check service tests: 13/13 passed, including the nullable `errorCode` response-contract regression test.
