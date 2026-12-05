'use client';

import { useEffect, useState } from 'react';

function detectWebGL(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: true });
    return !!gl;
  } catch {
    return false;
  }
}

/**
 * Safely gates WebGL/3D scenes on client mount, hardware WebGL support,
 * and OS prefers-reduced-motion settings.
 */
export function use3DCapability(): {
  ready: boolean;
  webgl: boolean;
  reducedMotion: boolean;
  canRender3D: boolean;
} {
  const [state, setState] = useState({
    ready: false,
    webgl: false,
    reducedMotion: false,
  });

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const webgl = detectWebGL();
    const update = () => {
      setState({
        ready: true,
        webgl,
        reducedMotion: media.matches,
      });
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  return {
    ...state,
    canRender3D: state.ready && state.webgl && !state.reducedMotion,
  };
}
