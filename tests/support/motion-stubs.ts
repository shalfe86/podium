type JsxFn = (
  type: string | ((props: Record<string, unknown>) => unknown),
  props: Record<string, unknown>,
) => unknown;

/**
 * Shared presentation-test stubs for motion/react, 3D flip cards, scroll stages,
 * and lazy 3D wrappers so deterministic VM tests inspect the clean primary DOM.
 */
export function resolveMotionStub(dependency: string, jsx: JsxFn): unknown {
  if (dependency === 'motion/react') {
    const m = new Proxy(
      {},
      {
        get: (_target, tag) => (props: Record<string, unknown>) =>
          jsx(String(tag), props),
      },
    );
    return { m };
  }
  if (dependency === 'next/dynamic') {
    return {
      __esModule: true,
      default: () => () => null,
    };
  }
  if (dependency === 'next/image') {
    return {
      __esModule: true,
      default: (props: Record<string, unknown>) => jsx('img', props),
    };
  }
  if (dependency === '@/components/motion/animated-number') {
    return {
      AnimatedNumber: ({
        value,
        decimals = 0,
        prefix = '',
        suffix = '',
        locale = false,
        className,
      }: {
        value: number;
        decimals?: number;
        prefix?: string;
        suffix?: string;
        locale?: boolean;
        className?: string;
      }) => {
        const formatted = !Number.isFinite(value)
          ? '—'
          : locale
            ? value.toLocaleString('en-US', {
                minimumFractionDigits: decimals,
                maximumFractionDigits: decimals,
              })
            : value.toFixed(decimals);
        return jsx('span', {
          className,
          children: `${prefix}${formatted}${suffix}`,
        });
      },
    };
  }
  if (dependency === '@/components/motion/use-3d-capability') {
    return {
      use3DCapability: () => ({
        ready: false,
        webgl: false,
        reducedMotion: false,
        canRender3D: false,
      }),
    };
  }
  if (dependency === '@/components/motion/webgl-error-boundary') {
    return {
      WebGLErrorBoundary: ({ children }: { children?: unknown }) =>
        children ?? null,
    };
  }
  if (dependency === '@/components/motion/flip-card-3d') {
    return {
      FlipCard3D: ({
        front,
      }: {
        front?: unknown | ((api: { flipped: boolean; toggle: () => void }) => unknown);
      }) =>
        typeof front === 'function'
          ? front({ flipped: false, toggle: () => {} })
          : (front ?? null),
      FlipTriggerButton: () => null,
    };
  }
  if (dependency === '@/components/motion/scroll-motion') {
    return {
      ScrollHeroStage: ({ children }: { children?: unknown }) =>
        children ?? null,
      ScrollReveal: ({ children }: { children?: unknown }) => children ?? null,
    };
  }
  return undefined;
}
