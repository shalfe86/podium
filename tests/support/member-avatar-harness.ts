import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

type Photo = {
  type: string;
  props: { src: string; alt: string; onError: () => void };
};
type AvatarTree = {
  type: string;
  props: { 'aria-hidden': string; children: string | Photo };
};

export function avatarHarness() {
  let failed: string | null = null;
  const loaded = {
    exports: {} as {
      MemberAvatar: (props: Record<string, unknown>) => AvatarTree;
    },
  };
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  runInNewContext(
    ts.transpileModule(
      readFileSync(
        new URL('../../components/league/member-avatar.tsx', import.meta.url),
        'utf8',
      ),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    ).outputText,
    {
      module: loaded,
      exports: loaded.exports,
      require: (name: string) => {
        if (name === 'react')
          return {
            useState: () => [
              failed,
              (value: string) => {
                failed = value;
              },
            ],
          };
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
        if (name === 'next/image') return { __esModule: true, default: 'img' };
        if (name.endsWith('.module.css'))
          return { default: { avatar: 'avatar' }, __esModule: true };
        throw new Error(`Unexpected avatar dependency ${name}`);
      },
    },
  );
  return loaded.exports.MemberAvatar;
}
export const renderMemberAvatar = (props: Record<string, unknown>) =>
  avatarHarness()(props);
