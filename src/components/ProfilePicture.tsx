import { avatarColors, avatarImage, type AvatarId } from '../cloud/avatars';

/** A profile's picture, or its first letter when none was chosen. */
export function ProfilePicture({ name, avatar, size = '10rem' }: { name: string; avatar?: AvatarId | null; size?: string }) {
  const [a, b] = avatarColors(avatar);
  return (
    <span className="profile-picture" style={{ width: size, height: size, background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true">
      {avatar ? <img src={avatarImage(avatar)} alt="" decoding="async" draggable={false} /> : <span className="profile-picture__letter">{name.trim().charAt(0).toUpperCase()}</span>}
    </span>
  );
}
