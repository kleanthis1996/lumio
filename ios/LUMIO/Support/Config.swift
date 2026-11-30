import Foundation

/// The LUMIO cloud this app talks to. These two values are public by design (the publishable
/// key only allows what the database's row-level security allows); they match src/config/cloud.ts,
/// which test/unit/ios-config.test.ts checks.
enum Config {
    static let cloudURL = "https://aoknxkojecdkiplbptuz.supabase.co"
    static let cloudKey = "sb_publishable_GEL4jqYH4CyTOoJpk5LQFg_plnFOMu_"
    static let stremioAPI = "https://api.strem.io/api/"
}
