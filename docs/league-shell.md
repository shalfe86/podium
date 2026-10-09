# V2 league shell foundation — Phase 2C-1

The presentation frame is owned by `components/league/league-shell.tsx`, its navigation component and `league-shell.module.css`. It stays mounted in the existing league page across `?view=` destination changes and initial league loading. The enclosing ConnectedLeague key still resets ownership when the league ID changes. This is a persistent client frame within the current page, not yet a nested route layout for future dedicated destinations.

## Boundary

LeagueShell accepts name, active view, presentation navigation items, connection text, PageHeader props, a feedback slot, optional actions through the header, pending-action state, a sign-out callback and rendered children. It never receives ContestResponse, DemoState, scoring facts, Supabase clients or period resolvers. ConnectedLeague retains selected slate/history, feature composition, mutation callbacks, commissioner checks, canonical/legacy adaptation and the existing contest controller invocation.

`PageHeader` owns compact title/context/subtitle/status/action layout. `FeedbackState` owns status/error announcements and action placement; callers retain message wording and retry policy. Both have scoped CSS modules. Existing Base UI Sheet supplies the mobile More dialog, focus management and keyboard dismissal. The shell supplies its title, description, explicit 44px close control and navigation items.

## Destinations and compatibility

| Label | Existing query / destination | Mobile | Desktop |
| --- | --- | --- | --- |
| Overview | `?view=overview` (additive) | Primary | Direct |
| Lineup | `?view=lineup` | Primary | Direct |
| Game Day | `?view=live` | Primary | Direct |
| Standings | `?view=standings` | More | Direct |
| Results | `?view=history` | More | Direct |
| Members | `?view=members` | More | Direct |
| Commissioner tools | `?view=members#commissioner-tools` | More; commissioner only | Utility; commissioner only |
| Profile / schedule / switch league / sign out | Existing destinations/callback | More | Utility |

Overview and Game Day temporarily render the exact existing combined home body. This explicit compatibility bridge avoids a feature-body split during shell work. Bare league URLs and unknown views now use Overview framing with that same content; all previously recognized query values retain their bodies. `live` bookmarks, Builder's Game Day link and history's selected-week → `live` transition remain unchanged. Results is a navigation label for the existing finalized weekly-history feature, whose internal "Weekly history" wording and season/finalization rules remain untouched.

The destination helper in `lib/features/leagues/league-navigation.ts` is a small presentation model, not an application routing framework or product context contract. It encodes IDs for links, groups desktop/mobile items explicitly and produces one active destination. Commissioner visibility is derived from the existing ConnectedLeague role check. The Members body still independently guards commissioner controls; the shortcut adds no authority. Sign-out remains the existing callback with its pending-mutation guard.

## Styling and responsive ownership

Only 24 additive `--podium-*` semantic variables enter globals.css: navy surfaces, divider, text/accent/feedback colors, six spacing steps, control/sheet radii, 44px controls, page gutter/content width and typography sizes. Existing variables and selectors are unchanged. Arial/Helvetica remains the font stack; no framework, font or package is added.

Desktop above 980px uses a 224px sticky, scrollable rail with destinations and a separate account-options group. There is no second top-tab system. At 980px and below, the rail is hidden and one fixed Overview / Lineup / Game Day / More bar appears. It uses 56px targets, safe-area padding and matching bottom content clearance. Header actions wrap at narrow widths; the More menu scrolls within 85dvh. A skip link targets the focusable main landmark; active links use aria-current, icons are decorative and controls have visible focus styles.

Legacy feature classes remain on a dedicated child wrapper to retain existing feature styling, including Player Select and table rules. Those classes do not style the new rail, toolbar, header or feedback. A shell-scoped compatibility selector preserves Player Select's existing temporary page-header/feedback isolation while navigation remains present. The old global shell/navigation rules remain for demo and other existing consumers. Feature cards, sports imagery, shortcuts, tables, Builder, Player Select and dialogs are deliberately not redesigned.

## Validation and deferred work

Local tests cover destination mapping, More grouping/active state, role visibility, query compatibility, sign-out callback/disabled state, shell/header markup and feedback announcements. Presentation tests evaluate actual TSX output with a local JSX runtime and Sheet stubs; they do not claim browser, viewport or Base UI focus-trap verification. Existing contest lifecycle/composition, period and LineupViewModel tests remain required.

Validation on 2026-10-06: 57 selected tests passed, including 12 new presentation/navigation tests; the 12 new tests were re-run after test-helper lint corrections. TypeScript passed across 205 tracked/task roots. Focused lint passes for the new/updated shell, navigation, primitives, route composition and tests. ConnectedLeague's pre-existing accessibility finding in the unchanged standings member cell was reproduced on the starting commit and left outside shell scope. The three CSS modules passed Next's pure-module transform and all referenced class exports were present. Existing global rules/declarations are unchanged.

Baseline AST comparisons confirm unchanged feature/data/controller statements, all five feature bodies (except the commissioner anchor), mutation and sign-out behavior. Next's installed CSS-module plugins validate scoped styles and referenced class exports; the existing global declarations/selectors are compared independently. Browser automation, hosted access and production jobs are excluded.

Next, redesign League Overview and separate its composition from Game Day behind this shell. Durable route layouts, feature-specific visual changes, a wider design-system migration and removal of remaining ConnectedLeague destination ownership remain later tasks. No chat or AI entrant functionality is introduced.
