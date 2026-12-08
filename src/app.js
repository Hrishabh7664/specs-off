/**
 * specs-off UI Controller
 * Connects the two-column experiment interface to SpecsOffOpticalModel.
 */
(function () {
  'use strict';

  const Model = window.SpecsOffOpticalModel;
  if (!Model) {
    throw new Error('SpecsOffOpticalModel failed to load.');
  }

  const SAMPLE_PRESETS = [
    { label: 'Sentence', text: 'The quick brown fox jumps over the lazy dog' },
    { label: 'Letters', text: 'E F P T O Z L P E D' },
    { label: 'Word', text: 'clarity' },
    { label: 'Mixed', text: 'Read 12345 without specs' },
  ];

  const DEFAULT_TEXT = SAMPLE_PRESETS[0].text;

  // Offscreen source canvas for crisp input text rendering
  const WORK_W = 640;
  const WORK_H = 400;
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = WORK_W;
  srcCanvas.height = WORK_H;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });

  const expCanvas = document.getElementById('experiment-canvas');
  expCanvas.width = WORK_W;
  expCanvas.height = WORK_H;
  const expCtx = expCanvas.getContext('2d');

  // DOM Elements
  const textInput = document.getElementById('sample-text');
  const presetsContainer = document.getElementById('text-presets');
  const comparePill = document.getElementById('compare-pill');
  const stageStatus = document.getElementById('stage-status');

  const modePrescBtn = document.getElementById('mode-prescription');
  const modeLiveBtn = document.getElementById('mode-live');
  const liveGroup = document.getElementById('live-tune-group');

  const sphereRange = document.getElementById('sphere-range');
  const sphereNum = document.getElementById('sphere-num');
  const sphereVal = document.getElementById('sphere-val');

  const liveRange = document.getElementById('live-range');
  const liveVal = document.getElementById('live-val');

  const distanceRange = document.getElementById('distance-range');
  const distanceNum = document.getElementById('distance-num');
  const distanceVal = document.getElementById('distance-val');

  const pupilRange = document.getElementById('pupil-range');
  const pupilNum = document.getElementById('pupil-num');
  const pupilVal = document.getElementById('pupil-val');

  const strengthRange = document.getElementById('strength-range');
  const strengthVal = document.getElementById('strength-val');

  const compareCheck = document.getElementById('compare-original');
  const resetBtn = document.getElementById('reset-btn');
  const errorBanner = document.getElementById('error-banner');

  // Diagnostics DOM
  const diagEffectiveD = document.getElementById('diag-effective-d');
  const diagBlurPx = document.getElementById('diag-blur-px');
  const diagBlurArcmin = document.getElementById('diag-blur-arcmin');
  const diagRegK = document.getElementById('diag-reg-k');
  const diagClipping = document.getElementById('diag-clipping');
  const diagRinging = document.getElementById('diag-ringing');
  const explanationText = document.getElementById('explanation-text');

  let state = Object.assign({}, Model.DEFAULT_PARAMS, {
    text: DEFAULT_TEXT,
  });

  function showError(msg) {
    if (!msg) {
      errorBanner.textContent = '';
      errorBanner.classList.remove('visible');
      return;
    }
    errorBanner.textContent = msg;
    errorBanner.classList.add('visible');
  }

  function renderCrispTextToSource(text) {
    const cleanText = (text || '').trim() || ' ';
    srcCtx.fillStyle = '#000000';
    srcCtx.fillRect(0, 0, WORK_W, WORK_H);

    // Choose font size based on text length so letters/words/sentences stay large & centered
    const len = cleanText.length;
    let fontSize = 52;
    if (len <= 3) fontSize = 112;
    else if (len <= 12) fontSize = 76;
    else if (len <= 24) fontSize = 58;
    else fontSize = 44;

    srcCtx.fillStyle = '#ffffff';
    srcCtx.font = `600 ${fontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
    srcCtx.textAlign = 'center';
    srcCtx.textBaseline = 'middle';

    const maxWidth = WORK_W - 64;
    const words = cleanText.split(/\s+/).filter(Boolean);
    const lines = [];
    let currentLine = '';

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const test = currentLine ? currentLine + ' ' + word : word;
      if (srcCtx.measureText(test).width > maxWidth && currentLine) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        currentLine = test;
      }
    }
    if (currentLine) lines.push(currentLine);

    const lineHeight = fontSize * 1.25;
    const startY = WORK_H / 2 - ((lines.length - 1) * lineHeight) / 2;
    for (let i = 0; i < lines.length; i++) {
      srcCtx.fillText(lines[i], WORK_W / 2, startY + i * lineHeight);
    }

    return srcCtx.getImageData(0, 0, WORK_W, WORK_H);
  }

  function syncControlsFromState() {
    textInput.value = state.text;

    const isLive = state.mode === 'live';
    modePrescBtn.setAttribute('aria-pressed', String(!isLive));
    modeLiveBtn.setAttribute('aria-pressed', String(isLive));
    liveGroup.classList.toggle('hidden', !isLive);

    sphereRange.value = state.sphereD;
    sphereNum.value = state.sphereD.toFixed(2);
    sphereVal.textContent = `+${state.sphereD.toFixed(2)} D`;

    liveRange.value = state.liveScale;
    liveVal.textContent = `${Math.round(state.liveScale * 100)}%`;

    distanceRange.value = state.distanceCm;
    distanceNum.value = state.distanceCm;
    distanceVal.textContent = `${state.distanceCm} cm`;

    pupilRange.value = state.pupilMm;
    pupilNum.value = state.pupilMm.toFixed(2);
    pupilVal.textContent = `${state.pupilMm.toFixed(2)} mm`;

    strengthRange.value = state.strength;
    strengthVal.textContent = state.strength.toFixed(2);

    compareCheck.checked = state.compareOriginal;
  }

  function updateDiagnosticsUI(diag) {
    const g = diag.geometry;
    diagEffectiveD.textContent = `+${g.effectiveDefocusD.toFixed(2)} D`;
    diagBlurPx.textContent = `${g.radiusPx.toFixed(1)} px${g.radiusClamped ? ' (clamped)' : ''}`;
    diagBlurArcmin.textContent = `${g.angularDiameterArcmin.toFixed(1)} arcmin`;
    diagRegK.textContent = diag.regularizationK.toExponential(1);

    const totalClip = diag.clippedLowPct + diag.clippedHighPct;
    diagClipping.textContent = `${totalClip.toFixed(1)}%`;
    diagClipping.className = 'diag-val' + (totalClip > 12 ? ' danger' : totalClip > 4 ? ' warn' : '');

    diagRinging.textContent = diag.ringingRisk;
    diagRinging.className = 'diag-val' + (diag.ringingRisk === 'high' ? ' danger' : diag.ringingRisk === 'moderate' ? ' warn' : '');

    if (diag.bypassReason === 'compare-original') {
      comparePill.textContent = 'Unmodified (Original)';
      stageStatus.textContent = 'Showing unmodified baseline text';
      explanationText.textContent =
        'Comparison active: pre-distortion is bypassed so you can compare against standard crisp rendering.';
    } else if (diag.bypassReason === 'negligible-blur') {
      comparePill.textContent = 'Pre-distorted (No-op)';
      stageStatus.textContent = 'Blur radius < 0.6 px — no pre-distortion needed';
      explanationText.textContent =
        'At this defocus, distance, and pupil size, the modeled geometric blur is smaller than one pixel.';
    } else {
      comparePill.textContent = 'Pre-distorted (Experimental)';
      stageStatus.textContent = `PSF ${diag.psfSizePx}×${diag.psfSizePx} px · Wiener K=${diag.regularizationK.toExponential(1)}`;
      explanationText.textContent =
        `Applying regularized Wiener deconvolution for +${g.effectiveDefocusD.toFixed(2)} D effective defocus ` +
        `at ${diag.params.distanceCm} cm (${diag.params.pupilMm.toFixed(2)} mm pupil). ` +
        (diag.ringingRisk === 'high'
          ? 'High clipping/ringing risk: lower Deconvolution strength or sphere power.'
          : 'Simulated model output only; actual human clarity depends on real eye optics.');
    }
  }

  let rafId = null;
  function scheduleRender() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      runPipeline();
    });
  }

  function runPipeline() {
    try {
      showError('');
      const normalized = Model.normalizeParams(state);
      state = Object.assign({}, state, normalized);
      syncControlsFromState();

      const inputImg = renderCrispTextToSource(state.text);
      const result = Model.processRgbaImage(inputImg.data, WORK_W, WORK_H, state);

      const outImg = expCtx.createImageData(WORK_W, WORK_H);
      outImg.data.set(result.rgba);
      expCtx.putImageData(outImg, 0, 0);

      updateDiagnosticsUI(result.diagnostics);
    } catch (err) {
      showError(`Model error: ${err && err.message ? err.message : 'Unexpected failure'}`);
    }
  }

  // Build preset buttons
  SAMPLE_PRESETS.forEach((preset) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.textContent = preset.label;
    btn.addEventListener('click', () => {
      state.text = preset.text;
      scheduleRender();
    });
    presetsContainer.appendChild(btn);
  });

  // Event listeners
  textInput.addEventListener('input', () => {
    state.text = textInput.value;
    scheduleRender();
  });

  modePrescBtn.addEventListener('click', () => {
    state.mode = 'prescription';
    scheduleRender();
  });

  modeLiveBtn.addEventListener('click', () => {
    state.mode = 'live';
    scheduleRender();
  });

  function bindPairedControl(rangeEl, numEl, key) {
    rangeEl.addEventListener('input', () => {
      state[key] = parseFloat(rangeEl.value);
      scheduleRender();
    });
    numEl.addEventListener('change', () => {
      const val = parseFloat(numEl.value);
      if (Number.isFinite(val)) {
        state[key] = val;
        scheduleRender();
      } else {
        syncControlsFromState();
      }
    });
  }

  bindPairedControl(sphereRange, sphereNum, 'sphereD');
  bindPairedControl(distanceRange, distanceNum, 'distanceCm');
  bindPairedControl(pupilRange, pupilNum, 'pupilMm');

  liveRange.addEventListener('input', () => {
    state.liveScale = parseFloat(liveRange.value);
    scheduleRender();
  });

  strengthRange.addEventListener('input', () => {
    state.strength = parseFloat(strengthRange.value);
    scheduleRender();
  });

  compareCheck.addEventListener('change', () => {
    state.compareOriginal = compareCheck.checked;
    scheduleRender();
  });

  resetBtn.addEventListener('click', () => {
    state = Object.assign({}, Model.DEFAULT_PARAMS, { text: DEFAULT_TEXT });
    scheduleRender();
  });

  // Initial render
  runPipeline();
})();
