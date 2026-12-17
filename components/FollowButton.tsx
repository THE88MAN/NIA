import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { Fonts, Radii } from '@/constants/theme';
import { mediaPalette } from '@/constants/themes';
import { useI18n } from '@/context/I18nContext';
import { useColors } from '@/context/ThemeContext';

type Props = {
  following: boolean;
  onPress: () => void;
  loading?: boolean;
  compact?: boolean;
  disabled?: boolean;
};

/** Voile sombre derrière « Abonné » : reste lisible sur une vidéo claire. */
const FOLLOWING_SCRIM = 'rgba(11, 11, 11, 0.7)';

/**
 * Bouton unique « Suivre » / « Abonné » de toute l'app.
 * Il est toujours posé sur un fond sombre (vidéo du fil, page profil) :
 * il prend donc la palette média du thème choisi (un thème clair bascule
 * sur NIA Original), avec un contraste AA pour le texte dans tous les thèmes.
 */
export function FollowButton({
  following,
  onPress,
  loading,
  compact,
  disabled,
}: Props) {
  const { t } = useI18n();
  const pal = mediaPalette(useColors());
  const label = following ? t('profile.followingAction') : t('profile.followAction');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: following, disabled: !!(disabled || loading), busy: !!loading }}
      disabled={disabled || loading}
      onPress={onPress}
      hitSlop={compact ? 10 : 6}
      style={({ pressed }) => [
        styles.base,
        compact && styles.compact,
        following
          ? { backgroundColor: FOLLOWING_SCRIM, borderWidth: 1, borderColor: pal.textPrimary }
          : { backgroundColor: pal.or },
        (disabled || loading) && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={following ? pal.textPrimary : pal.onAccent} />
      ) : (
        <Text
          numberOfLines={1}
          style={[styles.label, { color: following ? pal.textPrimary : pal.onAccent }]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minWidth: 88,
    height: 32,
    paddingHorizontal: 14,
    borderRadius: Radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compact: {
    minWidth: 72,
    height: 28,
    paddingHorizontal: 10,
  },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.85 },
  label: {
    fontFamily: Fonts.bold,
    fontSize: 12,
  },
});
