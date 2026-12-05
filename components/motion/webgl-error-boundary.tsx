'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  fallback: ReactNode;
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

/**
 * Isolates WebGL/Three.js rendering errors so any GPU/context failure
 * degrades cleanly to the existing 2D SVG presentation.
 */
export class WebGLErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Graceful fallback is rendered automatically.
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}
