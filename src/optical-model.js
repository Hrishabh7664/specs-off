/**
 * specs-off Optical Modeling Backend (Experimental Approximation)
 *
 * Implements a geometric-optics defocus Point Spread Function (PSF) and
 * regularized Wiener deconvolution for exploring prescription-guided
 * pre-distortion of text on a standard emissive display.
 *
 * IMPORTANT LIMITATIONS & ASSUMPTIONS:
 * - A standard display only controls pixel luminance, not optical wavefront phase.
 * - Software pre-distortion cannot recover spatial frequencies nulled by the eye's optics.
 * - PSF Model: Uniform circular disk (circle of confusion) parameterized by effective
 *   defocus (diopters), viewing distance (cm), and pupil diameter (mm), assuming
 *   nominal 96 CSS px/in (3.7795 px/mm) display pitch and sRGB gamma 2.2 linearization.
 * - This is an experimental approximation, NOT a clinical eye model or glasses replacement.
 *
 * EXTENSION POINTS FOR FUTURE WORK:
 * - Custom / Measured PSF: Replace `createDefocusPSF` with a measured Shack-Hartmann
 *   or double-pass retinal PSF array.
 * - Astigmatism & Higher-Order Aberrations: Parameterize PSF with cylinder power/axis
 *   or Zernike polynomial coefficients (elliptical/asymmetric kernel).
 * - Per-Eye Differences: Accept left/right eye parameter structs and render split/stereo views.
 * - Display Characterization: Incorporate measured subpixel layout, display MTF, and
 *   calibrated luminance-to-pixel LUTs instead of nominal gamma 2.2.
 * - OS / Display Driver Integration: System-wide pre-distortion would require a separately
 *   engineered, low-latency compositor/driver pipeline outside this browser prototype.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SpecsOffOpticalModel = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_PARAMS = Object.freeze({
    mode: 'prescription',       // 'prescription' | 'live'
    sphereD: 2.0,               // Effective hyperopic defocus / sphere power in diopters (+0.00 to +6.00 D)
    distanceCm: 50,             // Viewing distance in centimeters (25 to 150 cm)
    pupilMm: 3.5,               // Pupil diameter in millimeters (2.0 to 7.0 mm)
    strength: 0.55,             // Regularization control [0..1] (higher = sharper, more ringing/clipping)
    liveScale: 1.0,             // Live-mode multiplier [0..2] for interactive tuning of effective blur
    compareOriginal: false,     // When true, bypasses pre-distortion to show unmodified text
    pixelsPerMm: 96 / 25.4,     // Nominal CSS 96 DPI display pitch (~3.7795 px/mm)
  });

  const BOUNDS = Object.freeze({
    sphereD: { min: 0, max: 6, step: 0.25 },
    distanceCm: { min: 25, max: 150, step: 5 },
    pupilMm: { min: 2.0, max: 7.0, step: 0.25 },
    strength: { min: 0, max: 1, step: 0.01 },
    liveScale: { min: 0, max: 2, step: 0.05 },
    maxRadiusPx: 28,
    minRegularizationK: 1e-5,
    maxRegularizationK: 1e-1,
  });

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
  }

  /**
   * Validates and normalizes model parameters with safe bounds.
   */
  function normalizeParams(rawParams) {
    const p = Object.assign({}, DEFAULT_PARAMS, rawParams || {});
    const mode = p.mode === 'live' ? 'live' : 'prescription';
    const sphereD = clamp(Number(p.sphereD), BOUNDS.sphereD.min, BOUNDS.sphereD.max);
    const distanceCm = clamp(Number(p.distanceCm), BOUNDS.distanceCm.min, BOUNDS.distanceCm.max);
    const pupilMm = clamp(Number(p.pupilMm), BOUNDS.pupilMm.min, BOUNDS.pupilMm.max);
    const strength = clamp(Number(p.strength), BOUNDS.strength.min, BOUNDS.strength.max);
    const liveScale = clamp(Number(p.liveScale), BOUNDS.liveScale.min, BOUNDS.liveScale.max);
    const pixelsPerMm = clamp(Number(p.pixelsPerMm) || DEFAULT_PARAMS.pixelsPerMm, 1, 20);
    const compareOriginal = Boolean(p.compareOriginal);

    return {
      mode,
      sphereD,
      distanceCm,
      pupilMm,
      strength,
      liveScale,
      compareOriginal,
      pixelsPerMm,
    };
  }

  /**
   * Computes geometric circle-of-confusion blur radius in radians, mm, and pixels.
   *
   * Geometric optics approximation:
   *   angularBlurRadiusRad = 0.5 * (pupilMm / 1000) * effectiveDefocusD
   *   screenBlurRadiusMm   = angularBlurRadiusRad * (distanceCm * 10)
   *   blurRadiusPx         = screenBlurRadiusMm * pixelsPerMm
   */
  function computeBlurGeometry(params) {
    const effectiveD = params.mode === 'live'
      ? clamp(params.sphereD * params.liveScale, 0, BOUNDS.sphereD.max * BOUNDS.liveScale.max)
      : params.sphereD;

    const pupilM = params.pupilMm / 1000;
    const angularRadiusRad = 0.5 * pupilM * effectiveD;
    const angularDiameterArcmin = (2 * angularRadiusRad * 180 / Math.PI) * 60;
    const screenRadiusMm = angularRadiusRad * (params.distanceCm * 10);
    const rawRadiusPx = screenRadiusMm * params.pixelsPerMm;
    const radiusClamped = rawRadiusPx > BOUNDS.maxRadiusPx;
    const radiusPx = Math.min(BOUNDS.maxRadiusPx, rawRadiusPx);

    return {
      effectiveDefocusD: effectiveD,
      angularDiameterArcmin,
      screenRadiusMm,
      rawRadiusPx,
      radiusPx,
      radiusClamped,
    };
  }

  /**
   * 1D Cooley-Tukey radix-2 FFT (in-place). Length n must be a power of 2.
   */
  function fft1d(re, im, inverse) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const tr = re[i]; re[i] = re[j]; re[j] = tr;
        const ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (inverse ? 2 : -2) * Math.PI / len;
      const wRe = Math.cos(ang);
      const wIm = Math.sin(ang);
      const half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let curRe = 1;
        let curIm = 0;
        for (let j = 0; j < half; j++) {
          const idx1 = i + j;
          const idx2 = idx1 + half;
          const aRe = re[idx1];
          const aIm = im[idx1];
          const bRe = re[idx2] * curRe - im[idx2] * curIm;
          const bIm = re[idx2] * curIm + im[idx2] * curRe;
          re[idx1] = aRe + bRe;
          im[idx1] = aIm + bIm;
          re[idx2] = aRe - bRe;
          im[idx2] = aIm - bIm;
          const nextRe = curRe * wRe - curIm * wIm;
          curIm = curRe * wIm + curIm * wRe;
          curRe = nextRe;
        }
      }
    }
    if (inverse) {
      const inv = 1 / n;
      for (let i = 0; i < n; i++) {
        re[i] *= inv;
        im[i] *= inv;
      }
    }
  }

  /**
   * 2D separable FFT on W x H buffers (both W and H must be powers of 2).
   */
  function fft2d(re, im, W, H, inverse) {
    const rowRe = new Float64Array(W);
    const rowIm = new Float64Array(W);
    for (let y = 0; y < H; y++) {
      const off = y * W;
      for (let x = 0; x < W; x++) {
        rowRe[x] = re[off + x];
        rowIm[x] = im[off + x];
      }
      fft1d(rowRe, rowIm, inverse);
      for (let x = 0; x < W; x++) {
        re[off + x] = rowRe[x];
        im[off + x] = rowIm[x];
      }
    }
    const colRe = new Float64Array(H);
    const colIm = new Float64Array(H);
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) {
        const idx = y * W + x;
        colRe[y] = re[idx];
        colIm[y] = im[idx];
      }
      fft1d(colRe, colIm, inverse);
      for (let y = 0; y < H; y++) {
        const idx = y * W + x;
        re[idx] = colRe[y];
        im[idx] = colIm[y];
      }
    }
  }

  function nextPow2(n) {
    let p = 1;
    while (p < n) p <<= 1;
    return p;
  }

  /**
   * Generates a normalized 2D disk PSF (experimental geometric-optics approximation).
   * Anti-aliased edge transition prevents harsh grid quantization for small radii.
   */
  function createDefocusPSF(radiusPx) {
    const r = Math.max(0.5, radiusPx);
    const size = Math.ceil(r) * 2 + 1;
    const center = (size - 1) / 2;
    const data = new Float64Array(size * size);
    let sum = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = x - center;
        const dy = y - center;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const weight = Math.max(0, Math.min(1, r - dist + 0.5));
        data[y * size + x] = weight;
        sum += weight;
      }
    }
    if (sum > 0) {
      for (let i = 0; i < data.length; i++) data[i] /= sum;
    }
    return { data, size, radiusPx: r };
  }

  function psfToFFT(psf, W2, H2) {
    const re = new Float64Array(W2 * H2);
    const im = new Float64Array(W2 * H2);
    const size = psf.size;
    const data = psf.data;
    const half = Math.floor(size / 2);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const yy = ((y - half) % H2 + H2) % H2;
        const xx = ((x - half) % W2 + W2) % W2;
        re[yy * W2 + xx] = data[y * size + x];
      }
    }
    fft2d(re, im, W2, H2, false);
    return { re, im };
  }

  /**
   * Regularized Wiener deconvolution in the frequency domain.
   * Includes safeguards:
   * - K is bounded to [1e-5, 1e-1] to prevent unbounded noise/ringing amplification.
   * - Tracks out-of-gamut clipping statistics before clamping to [0, 1].
   */
  function wienerDeconvolve(linearImg, width, height, psfFFT, W2, H2, K) {
    const gRe = new Float64Array(W2 * H2);
    const gIm = new Float64Array(W2 * H2);

    // Zero-pad (black background)
    for (let y = 0; y < height; y++) {
      const src = y * width;
      const dst = y * W2;
      for (let x = 0; x < width; x++) {
        gRe[dst + x] = linearImg[src + x];
      }
    }

    fft2d(gRe, gIm, W2, H2, false);

    const fRe = new Float64Array(W2 * H2);
    const fIm = new Float64Array(W2 * H2);
    const hRe = psfFFT.re;
    const hIm = psfFFT.im;
    const total = W2 * H2;

    for (let i = 0; i < total; i++) {
      const hr = hRe[i];
      const hi = hIm[i];
      const gr = gRe[i];
      const gi = gIm[i];
      const denom = hr * hr + hi * hi + K;
      fRe[i] = (hr * gr + hi * gi) / denom;
      fIm[i] = (hr * gi - hi * gr) / denom;
    }

    fft2d(fRe, fIm, W2, H2, true);

    const out = new Float64Array(width * height);
    let clippedLowCount = 0;
    let clippedHighCount = 0;
    let minRaw = Infinity;
    let maxRaw = -Infinity;

    for (let y = 0; y < height; y++) {
      const src = y * W2;
      const dst = y * width;
      for (let x = 0; x < width; x++) {
        const v = fRe[src + x];
        if (v < minRaw) minRaw = v;
        if (v > maxRaw) maxRaw = v;
        if (v < 0) {
          clippedLowCount++;
          out[dst + x] = 0;
        } else if (v > 1) {
          clippedHighCount++;
          out[dst + x] = 1;
        } else {
          out[dst + x] = v;
        }
      }
    }

    const pixelCount = width * height;
    return {
      output: out,
      clippedLowPct: (clippedLowCount / pixelCount) * 100,
      clippedHighPct: (clippedHighCount / pixelCount) * 100,
      minRaw,
      maxRaw,
    };
  }

  /**
   * Converts sRGB RGBA Uint8ClampedArray to linear-light Float64Array [0..1].
   */
  function rgbaToLinearLuminance(rgba, width, height) {
    const n = width * height;
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = rgba[i * 4];
      const g = rgba[i * 4 + 1];
      const b = rgba[i * 4 + 2];
      // Standard Rec.709 luminance in [0..1]
      const srgb = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      out[i] = Math.pow(srgb, 2.2);
    }
    return out;
  }

  /**
   * Converts linear-light Float64Array [0..1] back to sRGB RGBA Uint8ClampedArray.
   */
  function linearLuminanceToRgba(linear, width, height, targetBuffer) {
    const n = width * height;
    const out = targetBuffer || new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
      const v = clamp(linear[i], 0, 1);
      const srgb = Math.round(Math.pow(v, 1 / 2.2) * 255);
      const off = i * 4;
      out[off] = srgb;
      out[off + 1] = srgb;
      out[off + 2] = srgb;
      out[off + 3] = 255;
    }
    return out;
  }

  /**
   * Main modular entry point:
   * Takes an input RGBA buffer (width x height) and model parameters,
   * returns { rgba, diagnostics } with the pre-distorted image and optical metrics.
   */
  function processRgbaImage(inputRgba, width, height, rawParams) {
    const params = normalizeParams(rawParams);
    const geom = computeBlurGeometry(params);

    // Map strength [0..1] to Wiener regularization K in [1e-1 .. 1e-5]
    const K = Math.pow(10, -1 - 4 * params.strength);

    const linearInput = rgbaToLinearLuminance(inputRgba, width, height);

    if (params.compareOriginal || geom.radiusPx < 0.6) {
      const rgba = linearLuminanceToRgba(linearInput, width, height);
      return {
        rgba,
        diagnostics: {
          params,
          geometry: geom,
          regularizationK: K,
          psfSizePx: geom.radiusPx < 0.6 ? 1 : Math.ceil(geom.radiusPx) * 2 + 1,
          applied: false,
          bypassReason: params.compareOriginal ? 'compare-original' : 'negligible-blur',
          clippedLowPct: 0,
          clippedHighPct: 0,
          ringingRisk: 'none',
          modelType: 'experimental-geometric-wiener',
        },
      };
    }

    const psf = createDefocusPSF(geom.radiusPx);
    const W2 = nextPow2(width + psf.size);
    const H2 = nextPow2(height + psf.size);
    const psfFFT = psfToFFT(psf, W2, H2);
    const deconv = wienerDeconvolve(linearInput, width, height, psfFFT, W2, H2, K);
    const rgba = linearLuminanceToRgba(deconv.output, width, height);

    const totalClippedPct = deconv.clippedLowPct + deconv.clippedHighPct;
    let ringingRisk = 'low';
    if (totalClippedPct > 12 || deconv.maxRaw > 2.2) {
      ringingRisk = 'high';
    } else if (totalClippedPct > 4 || deconv.maxRaw > 1.4) {
      ringingRisk = 'moderate';
    }

    return {
      rgba,
      diagnostics: {
        params,
        geometry: geom,
        regularizationK: K,
        psfSizePx: psf.size,
        applied: true,
        bypassReason: null,
        clippedLowPct: deconv.clippedLowPct,
        clippedHighPct: deconv.clippedHighPct,
        ringingRisk,
        modelType: 'experimental-geometric-wiener',
      },
    };
  }

  return {
    DEFAULT_PARAMS,
    BOUNDS,
    normalizeParams,
    computeBlurGeometry,
    createDefocusPSF,
    processRgbaImage,
  };
}));
