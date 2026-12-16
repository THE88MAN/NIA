/**
 * NIA — per-user Appearance theme tokens.
 * Brand rule: no pure white as primary text on dark themes.
 * Clair uses dark text on light backgrounds (and a darker ochre accent).
 *
 * Contrast (WCAG 2.x AA) is enforced by `__tests__/constants/themeContrast.test.ts`
 * (pairs in `lib/themeContrast.ts`): text ≥ 4.5:1 on noir / noirElevated /
 * noirSoft, disabled / control outlines ≥ 3:1, media tokens on pure white.
 * Change a value here → run `CONTRAST_TABLE=1 npx jest themeContrast`.
 */

export const THEME_STORAGE_KEY = '@nia/theme';

export type ThemeId =
  | 'gallery'
  | 'or'
  | 'original'
  | 'sable'
  | 'terre'
  | 'bronze'
  | 'nuit'
  | 'clair'
  | 'auto';

export const THEME_IDS: readonly ThemeId[] = [
  'gallery',
  'or',
  'original',
  'sable',
  'terre',
  'bronze',
  'nuit',
  'clair',
  'auto',
] as const;

export type ThemeColors = {
  /** App background */
  noir: string;
  noirElevated: string;
  noirSoft: string;
  terre: string;
  terreLight: string;
  /** Primary accent (ocre / bronze / etc.) — also aliased as `or` */
  or: string;
  orSoft: string;
  ocre: string;
  /**
   * Primary UI text / cream accent.
   * Dark themes: warm sable cream (never pure #FFF).
   * Clair: dark brown for contrast on light bg.
   */
  sable: string;
  sableMuted: string;
  vert: string;
  vertDeep: string;
  vertBaobab: string;
  rougeTerre: string;
  white: string;
  textPrimary: string;
  textSecondary: string;
  /** Tertiary text (hints, meta, placeholders) — still ≥ 4.5:1 (WCAG AA). */
  textMuted: string;
  /** Disabled labels / icons: dimmed but legible (≥ 3:1). */
  textDisabled: string;
  /** Decorative separators and card outlines (no contrast requirement). */
  border: string;
  /** Outline of interactive controls (outline buttons, inputs) — ≥ 3:1. */
  borderStrong: string;
  /** Destructive text / icons — ≥ 4.5:1 on every surface of the theme. */
  danger: string;
  overlay: string;
  /**
   * Text/icons over video / photo — always light cream, whatever the theme.
   * Pair with `mediaScrim` / `mediaScrimStrong` (never a theme surface).
   */
  onMedia: string;
  /** Secondary text over media (inactive tabs, meta). */
  onMediaMuted: string;
  /** Disabled controls over media (≥ 3:1 on `mediaScrimStrong`). */
  onMediaDisabled: string;
  /** Selected tool / accent over media (bright ochre). */
  onMediaAccent: string;
  /** Dark translucent backing for round buttons over media (icons, ≥ 3:1). */
  mediaScrim: string;
  /** Darker backing for bars / pills carrying text over media (≥ 4.5:1). */
  mediaScrimStrong: string;
  /** Text shadow colour for labels drawn straight on media. */
  mediaTextShadow: string;
  /** Icon/text on ocre accent buttons */
  onAccent: string;
  isDark: boolean;
};

/**
 * Tokens « sur média » : identiques dans tous les thèmes. Un contrôle posé sur
 * une vidéo ou une photo ne doit jamais dépendre de la surface claire d'un
 * thème (cf. `__tests__/constants/themeContrast.test.ts`, fond blanc pur).
 */
export const MEDIA_TOKENS = {
  onMedia: '#F5E6D3',
  onMediaMuted: 'rgba(245, 230, 211, 0.86)',
  onMediaDisabled: 'rgba(245, 230, 211, 0.6)',
  onMediaAccent: '#F0B26B',
  mediaScrim: 'rgba(0, 0, 0, 0.55)',
  mediaScrimStrong: 'rgba(0, 0, 0, 0.72)',
  mediaTextShadow: 'rgba(0, 0, 0, 0.75)',
} as const;

/**
 * Fondu sombre sous l'en-tête du fil (logo + onglets « Pour vous »…).
 * `band` couvre toute la zone logo + onglets : son opacité la plus faible
 * (bas de la rangée d'onglets) reste ≥ 0.72 pour garder ≥ 4.5:1 sur une
 * vidéo blanche. `tail` prolonge le fondu jusqu'à transparent sous les onglets.
 * Vérifié par `lib/themeContrast.ts` (lignes « fil »).
 */
export const FEED_TOP_FADE = {
  band: ['rgba(24, 17, 12, 0.82)', 'rgba(24, 17, 12, 0.74)'] as const,
  tail: ['rgba(24, 17, 12, 0.74)', 'rgba(24, 17, 12, 0)'] as const,
  tailHeight: 40,
  /** Couche la plus claire derrière les libellés des onglets. */
  weakestUnderTabs: 'rgba(24, 17, 12, 0.74)',
} as const;

/**
 * Couleurs fixes posées sur la vidéo (VideoCard), identiques dans tous les
 * thèmes : la vidéo reste sombre ou claire quel que soit le thème choisi.
 */
export const MEDIA_OVERLAY = {
  /** Pays et lieu sous le pseudo (texte et icône). */
  label: MEDIA_TOKENS.onMediaMuted,
  /** Fond des puces (pays, lieu, badges) : voile fort. */
  chipBackdrop: MEDIA_TOKENS.mediaScrimStrong,
  /** Texte et icônes d'accent des badges (18+, filtre, IA, son). */
  accent: MEDIA_TOKENS.onMediaAccent,
  /**
   * « J'aime » et « Enregistré » actifs sur le rail (sans voile derrière) :
   * teinte moyenne ≥ 3:1 à la fois sur une vidéo blanche et sur une vidéo noire.
   */
  activeIcon: '#C25E1C',
} as const;

const SHARED = {
  ...MEDIA_TOKENS,
  white: '#FFFFFF',
  vert: '#1B4D3E',
  vertDeep: '#143D31',
  vertBaobab: '#1B4D3E',
  /** Brand red for fills (record stop, live dot). Text uses `danger`. */
  rougeTerre: '#A33227',
  onAccent: '#0B0B0B',
} as const;

/** NIA Original — Noir #090A09 · Or #D99B3D · Sable #F3E8D8 */
export const ORIGINAL_COLORS: ThemeColors = {
  ...SHARED,
  noir: '#090A09',
  noirElevated: '#141512',
  noirSoft: '#1D1E1A',
  terre: '#805032',
  terreLight: '#A3704C',
  or: '#D99B3D',
  orSoft: '#E8B867',
  ocre: '#D99B3D',
  sable: '#F3E8D8',
  sableMuted: '#E8D9C4',
  textPrimary: '#F3E8D8',
  textSecondary: 'rgba(245, 230, 211, 0.8)',
  textMuted: 'rgba(245, 230, 211, 0.7)',
  border: 'rgba(245, 230, 211, 0.18)',
  overlay: 'rgba(11, 11, 11, 0.55)',
  textDisabled: 'rgba(245, 230, 211, 0.44)',
  borderStrong: 'rgba(245, 230, 211, 0.42)',
  danger: '#E5705F',
  vert: '#07372D',
  vertDeep: '#062B24',
  vertBaobab: '#07372D',
  isDark: true,
};

/** Sable — warmer sand emphasis */
export const SABLE_COLORS: ThemeColors = {
  ...SHARED,
  noir: '#12100E',
  noirElevated: '#1C1915',
  noirSoft: '#26221C',
  terre: '#8B5A2B',
  terreLight: '#A67C52',
  or: '#C9893A',
  orSoft: '#E0A85C',
  ocre: '#C9893A',
  sable: '#F7EBDD',
  sableMuted: '#EAD9C4',
  textPrimary: '#F7EBDD',
  textSecondary: 'rgba(247, 235, 221, 0.8)',
  textMuted: 'rgba(247, 235, 221, 0.7)',
  border: 'rgba(247, 235, 221, 0.22)',
  overlay: 'rgba(18, 16, 14, 0.55)',
  textDisabled: 'rgba(247, 235, 221, 0.44)',
  borderStrong: 'rgba(247, 235, 221, 0.42)',
  danger: '#E5705F',
  isDark: true,
};

/** Terre — deep brown */
export const TERRE_COLORS: ThemeColors = {
  ...SHARED,
  noir: '#1A100C',
  noirElevated: '#241610',
  noirSoft: '#2E1E16',
  terre: '#5C3317',
  terreLight: '#7A4A28',
  or: '#CC7F3C',
  orSoft: '#D4894A',
  ocre: '#CC7F3C',
  sable: '#E8D5C0',
  sableMuted: '#D4C0A8',
  textPrimary: '#E8D5C0',
  textSecondary: 'rgba(232, 213, 192, 0.8)',
  textMuted: 'rgba(232, 213, 192, 0.7)',
  border: 'rgba(232, 213, 192, 0.18)',
  overlay: 'rgba(26, 16, 12, 0.6)',
  textDisabled: 'rgba(232, 213, 192, 0.48)',
  borderStrong: 'rgba(232, 213, 192, 0.45)',
  danger: '#EA7B6A',
  isDark: true,
};

/** Bronze — metallic bronze accents */
export const BRONZE_COLORS: ThemeColors = {
  ...SHARED,
  noir: '#0E0C0A',
  noirElevated: '#181512',
  noirSoft: '#221E19',
  terre: '#6B4E2E',
  terreLight: '#8A6A3E',
  or: '#CD7F32',
  orSoft: '#E0A04A',
  ocre: '#CD7F32',
  sable: '#F0E4D4',
  sableMuted: '#DCCDB8',
  textPrimary: '#F0E4D4',
  textSecondary: 'rgba(240, 228, 212, 0.8)',
  textMuted: 'rgba(240, 228, 212, 0.7)',
  border: 'rgba(205, 127, 50, 0.28)',
  overlay: 'rgba(14, 12, 10, 0.55)',
  textDisabled: 'rgba(240, 228, 212, 0.44)',
  borderStrong: 'rgba(205, 127, 50, 0.7)',
  danger: '#E5705F',
  isDark: true,
};

/** Nuit — deeper black / cool */
export const NUIT_COLORS: ThemeColors = {
  ...SHARED,
  noir: '#050508',
  noirElevated: '#0C0C12',
  noirSoft: '#14141C',
  terre: '#3D3A4A',
  terreLight: '#5A5670',
  or: '#C4783A',
  orSoft: '#D9945C',
  ocre: '#C4783A',
  sable: '#E8E4F0',
  sableMuted: '#C8C4D4',
  textPrimary: '#E8E4F0',
  textSecondary: 'rgba(232, 228, 240, 0.8)',
  textMuted: 'rgba(232, 228, 240, 0.7)',
  border: 'rgba(232, 228, 240, 0.14)',
  overlay: 'rgba(5, 5, 8, 0.6)',
  textDisabled: 'rgba(232, 228, 240, 0.44)',
  borderStrong: 'rgba(232, 228, 240, 0.4)',
  danger: '#E5705F',
  isDark: true,
};

/** Clair — light mode (dark text on light bg) */
export const CLAIR_COLORS: ThemeColors = {
  ...SHARED,
  noir: '#FAF6F0',
  noirElevated: '#FFFFFF',
  noirSoft: '#EFE6DA',
  terre: '#6B3E26',
  terreLight: '#8B5A2B',
  or: '#9A5214',
  orSoft: '#B8692A',
  ocre: '#9A5214',
  sable: '#1A120C',
  sableMuted: '#3D2E22',
  textPrimary: '#1A120C',
  textSecondary: 'rgba(26, 18, 12, 0.82)',
  textMuted: 'rgba(26, 18, 12, 0.72)',
  border: 'rgba(26, 18, 12, 0.16)',
  overlay: 'rgba(250, 246, 240, 0.7)',
  textDisabled: 'rgba(26, 18, 12, 0.5)',
  borderStrong: 'rgba(26, 18, 12, 0.5)',
  danger: '#A33227',
  onAccent: '#FAF6F0',
  isDark: false,
};

/** Resolved palette ids (excludes `auto`) */
/** Galerie vivante — papier ivoire, encre cacao, terre cuite et or décoratif. */
export const GALLERY_COLORS: ThemeColors = {
  ...CLAIR_COLORS,
  noir: '#F6EFE3',
  noirElevated: '#FFFAF2',
  noirSoft: '#EADBC7',
  terre: '#A14129',
  terreLight: '#BC6245',
  or: '#923A25',
  orSoft: '#AA5032',
  ocre: '#923A25',
  sable: '#30231D',
  sableMuted: '#514035',
  textPrimary: '#30231D',
  textSecondary: '#5B463A',
  textMuted: '#645044',
  textDisabled: '#786452',
  border: '#D7C3A9',
  borderStrong: '#89725C',
  danger: '#963126',
  onAccent: '#FFF7EB',
  overlay: 'rgba(48,35,29,0.45)',
};

/**
 * Or — papier ivoire chaud, encre brun profond et or bruni. L'or est assez
 * sombre pour rester lisible en petit texte sur l'ivoire (AA, au moins 4,5:1).
 */
export const OR_COLORS: ThemeColors = {
  ...CLAIR_COLORS,
  noir: '#FAF4E6',
  noirElevated: '#FFFBF2',
  noirSoft: '#EFE3C8',
  terre: '#8A5A2B',
  terreLight: '#A8763F',
  or: '#7D5A0A',
  orSoft: '#946C12',
  ocre: '#7D5A0A',
  sable: '#2A1C0C',
  sableMuted: '#47341C',
  textPrimary: '#2A1C0C',
  textSecondary: '#55401F',
  textMuted: '#5E4823',
  textDisabled: '#7E6845',
  border: '#DCC9A3',
  borderStrong: '#86704A',
  danger: '#9A2E22',
  onAccent: '#FFF8E8',
  overlay: 'rgba(42, 28, 12, 0.45)',
  isDark: false,
};

export type ResolvedThemeId = Exclude<ThemeId, 'auto'>;

export const THEME_PALETTES: Record<ResolvedThemeId, ThemeColors> = {
  gallery: GALLERY_COLORS,
  or: OR_COLORS,
  original: ORIGINAL_COLORS,
  sable: SABLE_COLORS,
  terre: TERRE_COLORS,
  bronze: BRONZE_COLORS,
  nuit: NUIT_COLORS,
  clair: CLAIR_COLORS,
};

export function isThemeId(value: string | null | undefined): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

/** Roll out the chosen identity once, while preserving explicitly selected variants. */
export function restoredThemeId(stored: string | null, galleryIntroduced: boolean): ThemeId {
  if (!isThemeId(stored)) return 'gallery';
  if (!galleryIntroduced && stored === 'original') return 'gallery';
  return stored;
}

export function resolveThemeColors(
  themeId: ThemeId,
  systemScheme: 'light' | 'dark' | null | undefined,
): ThemeColors {
  if (themeId === 'auto') {
    return systemScheme === 'light' ? CLAIR_COLORS : ORIGINAL_COLORS;
  }
  return THEME_PALETTES[themeId];
}

/** Preview swatch for the appearance picker (accent + bg). */
export function themePreview(themeId: ThemeId): { bg: string; accent: string } {
  if (themeId === 'auto') {
    return { bg: ORIGINAL_COLORS.noir, accent: CLAIR_COLORS.noir };
  }
  const c = THEME_PALETTES[themeId];
  return { bg: c.noir, accent: c.or };
}

/**
 * Palette des écrans et panneaux posés sur un média plein écran (caméra,
 * éditeur) : un thème sombre garde ses couleurs, Clair (et Auto en clair)
 * bascule sur NIA Original. Le texte sable reste lisible sur la vidéo et
 * sur les voiles sombres, quel que soit le thème choisi dans Apparence.
 */
export function mediaPalette(colors: ThemeColors): ThemeColors {
  return colors.isDark ? colors : ORIGINAL_COLORS;
}
