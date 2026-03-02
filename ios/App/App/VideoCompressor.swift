//
//  VideoCompressor.swift
//  App
//
//  Created by Jason Wright on 12/10/25.
//
import Foundation
import AVFoundation
import Capacitor

@objc(VideoCompressor)
public class VideoCompressor: NSObject {

    @objc public func compress(
        path: String,
        start: Double?,
        end: Double?,
        targetWidth: Double?,
        bitrateMbps: Double?,
        completion: @escaping (Result<[String: Any], Error>) -> Void
    ) {
        // Normalize URL
        let url: URL
        if path.hasPrefix("file://") {
            url = URL(string: path) ?? URL(fileURLWithPath: (path as NSString).expandingTildeInPath)
        } else {
            url = URL(fileURLWithPath: (path as NSString).expandingTildeInPath)
        }

        let asset = AVURLAsset(url: url)

        // Choose preset – 720p as a good balance
        let preset = AVAssetExportPreset1280x720
        guard AVAssetExportSession.exportPresets(compatibleWith: asset).contains(preset),
              let exportSession = AVAssetExportSession(asset: asset, presetName: preset) else {
            completion(.failure(NSError(domain: "VideoCompressor", code: -1, userInfo: [
                NSLocalizedDescriptionKey: "Export preset not supported"
            ])))
            return
        }

        // Output URL in temp directory
        let tempDir = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
        let outputURL = tempDir.appendingPathComponent("snurfed_compressed_\(UUID().uuidString).mp4")

        exportSession.outputURL = outputURL
        exportSession.outputFileType = .mp4

        // Optional trim
        if let start = start {
            let startTime = CMTime(seconds: max(0, start), preferredTimescale: 600)
            let durationSeconds: Double
            if let end = end, end > start {
                durationSeconds = end - start
            } else {
                durationSeconds = CMTimeGetSeconds(asset.duration) - start
            }
            let duration = CMTime(seconds: max(0.1, durationSeconds), preferredTimescale: 600)
            exportSession.timeRange = CMTimeRange(start: startTime, duration: duration)
        }

        // Optional bitrate hint (encoder may ignore)
        if let bitrateMbps = bitrateMbps {
            let bitsPerSecond = Int(bitrateMbps * 1_000_000.0)
            exportSession.fileLengthLimit = 0 // no file size cap, just hint
            exportSession.videoComposition = exportSession.videoComposition
            exportSession.audioMix = exportSession.audioMix
            exportSession.metadata = exportSession.metadata
            exportSession.shouldOptimizeForNetworkUse = true
            // Note: AVAssetExportSession doesn’t expose direct bitrate, but the preset
            // already roughly controls quality. We keep this here in case you later
            // migrate to AVAssetWriter for fine-grained control.
            print("[VideoCompressor] Requested bitrate ~\(bitsPerSecond) bps")
        }

        exportSession.shouldOptimizeForNetworkUse = true

        exportSession.exportAsynchronously {
            switch exportSession.status {
            case .completed:
                let durationSec = CMTimeGetSeconds(asset.duration)
                let fileSize = (try? FileManager.default.attributesOfItem(atPath: outputURL.path)[.size] as? NSNumber)?.intValue ?? 0

                let result: [String: Any] = [
                    "path": outputURL.absoluteString,
                    "size": fileSize,
                    "duration": durationSec
                ]
                completion(.success(result))

            case .failed, .cancelled:
                let error = exportSession.error ?? NSError(
                    domain: "VideoCompressor",
                    code: -2,
                    userInfo: [NSLocalizedDescriptionKey: "Export failed"]
                )
                completion(.failure(error))

            default:
                let error = exportSession.error ?? NSError(
                    domain: "VideoCompressor",
                    code: -3,
                    userInfo: [NSLocalizedDescriptionKey: "Unknown export state"]
                )
                completion(.failure(error))
            }
        }
    }
}

