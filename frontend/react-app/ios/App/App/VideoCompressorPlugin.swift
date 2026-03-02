import Foundation
import Capacitor

@objc(VideoCompressorPlugin)
public class VideoCompressorPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "VideoCompressorPlugin"
    public let jsName = "VideoCompressor"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "compress", returnType: CAPPluginReturnPromise)
    ]

    private let implementation = VideoCompressor()

    @objc func compress(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("path is required")
            return
        }

        let start = call.getDouble("start")
        let end = call.getDouble("end")
        let targetWidth = call.getDouble("targetWidth")
        let bitrate = call.getDouble("bitrateMbps")

        implementation.compress(
            path: path,
            start: start,
            end: end,
            targetWidth: targetWidth,
            bitrateMbps: bitrate
        ) { result, error in
            if let error = error {
                call.reject(error.localizedDescription)
            } else if let result = result {
                call.resolve(result)
            } else {
                call.reject("Unknown compression error")
            }
        }
    }
}

