# specs-off

An experimental web prototype exploring whether prescription-guided image pre-distortion can improve perceived text clarity on a standard laptop display for viewers with hyperopia (farsightedness).

## Research Question & Prototype

When a farsighted viewer looks at a nearby screen without corrective lenses, the eye focuses light behind the retina, producing a defocused retinal image. This prototype tests whether pre-distorting displayed text—using an inverse filter matched to a simplified defocus model—can partially counteract that blur before light reaches the eye.

The interface provides a single-window, two-column research layout: a large primary display area on the left showing the pre-distorted text, and an experimental control panel on the right.

## User Workflow

1. Enter custom letters, words, or a short sentence (or choose a representative sample preset) to render in the left display area.
2. Select **Prescription Entry** to input an approximate sphere power in diopters (quarter-diopter steps), viewing distance in centimeters, and pupil diameter in millimeters—or switch to **Tune Live** to interactively scale the modeled defocus while observing the text directly.
3. Adjust deconvolution strength to balance perceived sharpness against contrast clipping and ringing artifacts, and optionally toggle **Compare unmodified text** to switch between the baseline and pre-distorted rendering.

## Optical-Model Approach & Assumptions

The optical backend is structured as a modular experimental approximation:

- **Point Spread Function (PSF):** Models refractive defocus as a uniform circular disk (geometric circle of confusion) parameterized by effective defocus (diopters), viewing distance (cm), and pupil diameter (mm), assuming a nominal 96 CSS px/in display pitch and sRGB gamma 2.2 linearization.
- **Regularized Deconvolution:** Uses frequency-domain Wiener deconvolution with bounded regularization to limit noise and ringing amplification, along with safeguards for extreme parameter combinations and out-of-gamut pixel clipping.
- **Model vs. Human Perception:** Model diagnostics reflect simulated optical geometry and display signal limits, not measured human visual acuity.

## Physical Limits & Disclaimer

**This prototype is not a medical device, does not provide medical advice, and is not a replacement for prescribed glasses or contact lenses.**

A conventional emissive display can only control pixel luminance—it cannot change the optical focus or wavefront phase of outgoing light. Software-only pre-distortion is fundamentally constrained by display dynamic range (which causes clipping and ringing) and cannot recover spatial frequencies completely nulled by the eye's optics. Entering a glasses prescription alone also does not capture an individual's full optical behavior.

## Future Directions

- Incorporating measured eye PSFs (e.g., from wavefront aberrometry) rather than an idealized geometric disk.
- Extending the eye model to include astigmatism, higher-order aberrations, accommodation dynamics, and per-eye differences.
- Modeling measured display characteristics, including subpixel geometry and calibrated luminance response.
- Running controlled human-subject readability studies to evaluate actual perceptual gains.
- Exploring OS-level or display-driver integration only after substantial engineering and clinical validation.
