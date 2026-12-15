# PhysioMirror

**Offline, gyro-calibrated 3D physiotherapy coaching on a standard Android smartphone.**

PhysioMirror turns a phone propped against a wall on the floor into a private, real-time biomechanical coach for unsupervised home rehab. It tracks 33 3D joints locally at 30–60 FPS, removes floor-tilt camera distortion using the phone's 6-axis IMU, coaches form faults out loud in Indian languages, and exports a 12 KB recovery summary card to the patient's physiotherapist on WhatsApp without saving any video.

- **[Read the 9-Slide Concept & Architecture Deck (`PhysioMirror-Pitch-Deck.pdf`)](./PhysioMirror-Pitch-Deck.pdf)**
- **[View the Interactive Web Deck & Local Webcam Pose Harness (`nigamroy.github.io/PhysioMirror`)](https://nigamroy.github.io/PhysioMirror/)**
- **[Inspect the Core Kotlin 3D Kinematics & IMU Engine (`android-core/BiomechanicsEngine.kt`)](./android-core/BiomechanicsEngine.kt)**

[![PhysioMirror 9-Slide Concept Deck](./assets/deck-cover.png)](./PhysioMirror-Pitch-Deck.pdf)

---

## Why I am building this

After an ACL reconstruction, knee replacement, or frozen-shoulder diagnosis in India, most patients get two or three supervised clinic sessions and a printed sheet of stick-figure exercises. The actual recovery happens across 300+ unsupervised reps per week at home.

Clinical studies put unsupervised home-exercise non-adherence at **50–70%** (*Jack et al., Br J Sports Med*), and India has roughly **0.59 physiotherapists per 10,000 people**, concentrated in metro clinics at ₹600–₹1,500 per visit. When patients exercise alone without feedback, they unconsciously compensate around pain—letting the knee cave inward (medial valgus), arching the lower back, or rushing eccentric holds. Counting reps without catching those compensations reinforces bad motor patterns instead of healing them.

---

## What breaks in generic pose apps (and what PhysioMirror does differently)

1. **Floor-Tilt Perspective Error (Fixed via 6-Axis IMU Deskew):**
   Nobody owns a chest-height tripod at home; people lean their phone against a water bottle or wall on the floor at a 15°–22° upward angle. Standard 2D screen-space pose trackers misread foreshortened joint angles by up to ±18°. PhysioMirror fuses Android's `Sensor.TYPE_ROTATION_VECTOR` (100 Hz gyroscope + accelerometer) with MediaPipe's metric 3D world landmarks and rotates every frame back into the true gravity-aligned vertical plane:

   $$\mathbf{p}_{\text{world}} = R_x(-\theta)\, R_z(-\phi)\, \mathbf{p}_{\text{cam}}$$

2. **Eyes-Free Audio Coaching From 6 Feet Away:**
   You cannot read a 6-inch screen on the floor mid-squat. PhysioMirror uses a pitch-mapped depth tone plus offline regional Android TTS (**Hindi, Tamil, Telugu, Kannada, and English**) with a 2.8-second cooldown queue so corrections stay calm and actionable (*"घुटने को अंदर मत मोड़िए, पंजों की सीध में बाहर रखें"*).

3. **Zero-Video Privacy & 12 KB WhatsApp Doctor Card:**
   Bedroom video never touches disk or the network—`CameraX` `ImageProxy` buffers stay in volatile RAM and close within 16 ms. At the end of a set, the app generates a 12 KB clinical summary card (peak ROM progression, clean vs. compensated reps, bilateral asymmetry, pain VAS log) that the patient can forward to their physiotherapist on WhatsApp.

4. **Deterministic Biomechanics (No LLM in the Measurement Loop):**
   Clinical joint angles should never be guessed by a language model. Movement phases (`READY → ECCENTRIC → ISOMETRIC_HOLD → CONCENTRIC`) and faults (`Pain ROM ceiling > Valgus > Trunk collapse > Fast descent`) run in a strict Kotlin finite-state machine paired with an adaptive 1-Euro low-pass filter (`android-core/BiomechanicsEngine.kt`).

---

## On-Device Hardware Stack

| Subsystem | Role in PhysioMirror |
| :--- | :--- |
| **Adreno GPU / Hexagon NPU** | Runs MediaPipe BlazePose GHUM 3D FP16 locally at `<16 ms` per frame (45–60 FPS) so fast eccentric compensations are captured cleanly. |
| **Wide-Angle CameraX (`YUV_420_888`)** | Full head-to-ankle framing inside compact 5–6 ft Indian bedrooms using zero-copy GPU buffers (`<110 MB` RAM). |
| **100 Hz 6-Axis IMU** | Continuous floor-tilt pitch/roll measurement for 3D landmark deskewing. |
| **Stereo Speakers & Rear Torch** | Room-filling regional voice cues; torch double-blink confirms framing lock once full body is in view. |
| **Sustained Thermal Headroom** | Maintains steady frame rate across an 18–20 minute multi-set rehab routine without throttling mid-set. |

---

## Initial 6 Clinical Exercise Protocols

1. **Mini / Box Squat (45°–90°)** — Post-ACL & knee OA (tracks knee flexion, medial valgus, trunk lean, eccentric tempo).
2. **Seated Terminal Knee Extension** — Total knee replacement (tracks full lockout extension lag & 3-second quad hold).
3. **Standing Shoulder Abduction** — Frozen shoulder (tracks glenohumeral angle & upper-trap shrug compensation).
4. **Glute Bridge** — Lower-back rehab (tracks hip extension alignment & lumbar hyperextension).
5. **Standing Hip Abduction** — Hip recovery & balance (tracks frontal abduction & lateral torso lean).
6. **Single-Leg / Tandem Stance** — Ankle sprain & fall prevention (tracks center-of-mass sway & pelvis level).

### Honest Real-World Constraints Handled
- **Loose Indian clothing (kurta / salwar / loose pyjamas):** When lower-limb landmark visibility drops below `0.65`, fault scoring pauses rather than firing false alerts, and audio prompts a 30° quarter-turn stance.
- **Safety boundary:** Clinician-configured `safeMinAngleCeilingDeg` prevents over-flexion on healing grafts; voice keyword *"Stop" / "रुको"* halts a set immediately. PhysioMirror is strictly an adherence and form-tracking aid for prescribed exercises—it does not diagnose or prescribe.

---

## 5-Day Prototype Schedule (Dec 16 – Dec 20)

| Date | Deliverable |
| :--- | :--- |
| **Dec 16** | Native Kotlin + Compose APK with `CameraX` GPU stream and MediaPipe 33-joint 3D overlay at 45–60 FPS offline. |
| **Dec 17** | Connect `TYPE_ROTATION_VECTOR` IMU deskew to [`BiomechanicsEngine.kt`](./android-core/BiomechanicsEngine.kt); validate `<4°` variance across `0°–20°` tilt. |
| **Dec 18** | Eyes-free audio engine (depth pitch tone + offline Hindi, Tamil, Telugu, Kannada & English TTS). |
| **Dec 19** | All 6 orthopedic protocols, Room local session store, and 12 KB WhatsApp clinical card PDF/PNG exporter. |
| **Dec 20** | Loose-clothing & backlight field testing, FPS/latency telemetry overlay, and 2-minute uncut live demo video. |

---

## Repository Contents

```text
PhysioMirror/
├── PhysioMirror-Pitch-Deck.pdf     # 9-slide 16:9 concept & architecture deck
├── README.md                       # Project overview and technical notes
├── android-core/
│   └── BiomechanicsEngine.kt       # 3D IMU deskew, 1-Euro filter & knee-rehab FSM
├── assets/
│   └── deck-cover.png              # Slide 01 visual preview
└── docs/
    ├── index.html                  # Interactive web deck + local browser pose harness
    └── PhysioMirror-Pitch-Deck.pdf # Direct PDF download for GitHub Pages
```

Built by **Nigam Roy** for the **iQOO Builders Cup — India Edition (HealthTech Track)**.
