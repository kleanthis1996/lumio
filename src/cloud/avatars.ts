/**
 * Profile pictures (the same set on the TVs, iPhone and iPad). Stored in the LUMIO account as
 * the short id; the image ships with each app (public/avatars, ios Assets). Artwork: Twemoji by
 * Twitter, CC BY 4.0 (public/avatars/CREDITS.txt).
 */
export const AVATARS = [
  { id: 'astronaut', colors: ['#3d339e', '#6b4de6'] },
  { id: 'fox', colors: ['#5c3d9e', '#9e61db'] },
  { id: 'bear', colors: ['#db853d', '#a85c2e'] },
  { id: 'owl', colors: ['#334d8f', '#5c80d1'] },
  { id: 'cat', colors: ['#eb9e66', '#db6b80'] },
  { id: 'panda', colors: ['#4d9980', '#336680'] },
  { id: 'lion', colors: ['#f2b34d', '#d97333'] },
  { id: 'unicorn', colors: ['#e680cc', '#8c66f2'] },
  { id: 'robot', colors: ['#59738f', '#334066'] },
  { id: 'rocket', colors: ['#262666', '#804dcc'] },
] as const;

export type AvatarId = (typeof AVATARS)[number]['id'];

export function validAvatar(v: unknown): AvatarId | null {
  return typeof v === 'string' && AVATARS.some((a) => a.id === v) ? (v as AvatarId) : null;
}

export const avatarImage = (id: AvatarId) => `./avatars/${id}.png`;

export function avatarColors(id: AvatarId | null | undefined): readonly string[] {
  return AVATARS.find((a) => a.id === id)?.colors ?? ['#1b1a45', '#9b5cff'];
}

export const AVATAR_CREDIT = 'Twemoji by Twitter, CC BY 4.0';
