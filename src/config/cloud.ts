cd ~/Documents/lumio
cat > src/config/cloud.ts <<'EOF'
/**
 * LUMIO cloud project (Supabase). Both values are public by design: the publishable (anon) key
 * only lets a client talk to the project, and row-level security decides what each signed-in
 * account may read or write (cloud/supabase/migrations). Empty = cloud features are off and
 * LUMIO works exactly as before. Filled in once the project exists (docs/CLOUD.md).
 */
export const CLOUD_CONFIG = {
  url: 'https://aoknxkojecdkiplbptuz.supabase.co',
  anonKey: 'sb_publishable_GEL4jqYH4CyTOoJpk5LQFg_plnFOMu_',
};

export const cloudConfigured = () => /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(CLOUD_CONFIG.url) && CLOUD_CONFIG.anonKey.length > 20;
EOF
git diff --stat