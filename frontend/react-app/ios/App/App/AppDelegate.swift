import UIKit
import Capacitor
import UserNotifications

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        // Ensure banners/sounds/badges can be presented while the app is in the foreground.
        UNUserNotificationCenter.current().delegate = self

        return true
    }

    // MARK: - Push Notifications (APNs -> Capacitor bridge)

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        // Forward APNs device token to Capacitor PushNotifications plugin
        NotificationCenter.default.post(
            name: Notification.Name.capacitorDidRegisterForRemoteNotifications,
            object: deviceToken
        )
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        // Forward failure to Capacitor PushNotifications plugin
        NotificationCenter.default.post(
            name: Notification.Name.capacitorDidFailToRegisterForRemoteNotifications,
            object: error
        )
    }

    // MARK: - UIApplication lifecycle (unchanged)

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, etc.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of transition from background to active state.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks paused while inactive.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate.
    }

    // MARK: - Deep links / Universal links (keep existing Capacitor proxy calls)

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey : Any] = [:]
    ) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(
        _ application: UIApplication,
        continue userActivity: NSUserActivity,
        restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
    ) -> Bool {
        return ApplicationDelegateProxy.shared.application(
            application,
            continue: userActivity,
            restorationHandler: restorationHandler
        )
    }
}

// MARK: - Foreground presentation (banner/sound/badge)
extension AppDelegate: UNUserNotificationCenterDelegate {
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        // When a push arrives while the app is open, show it like a normal notification.
        completionHandler([.banner, .sound, .badge])
    }

    // Optional: if you need to observe user taps at the iOS level you can implement:
    // func userNotificationCenter(_ center: UNUserNotificationCenter,
    //                             didReceive response: UNNotificationResponse,
    //                             withCompletionHandler completionHandler: @escaping () -> Void) {
    //   completionHandler()
    // }
}
