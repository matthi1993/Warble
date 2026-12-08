import CryptoKit
import Photos
import Tauri
import UIKit
import UniformTypeIdentifiers

struct AccessArgs: Decodable { let full: Bool? }
struct ListArgs: Decodable { let albumIds: [String] }
struct FingerprintArgs: Decodable { let ids: [String] }
struct RequestArgs: Decodable {
  let url: String
  let method: String
  let headers: [String: String]
  let body: String?
  let timeoutMs: Double
}
struct UploadArgs: Decodable {
  let url: String
  let mediaId: String
  let headers: [String: String]
  let timeoutMs: Double
}

/// Photo library access and HTTP transport for Warble Lark on iOS.
final class MediaLibraryPlugin: Plugin {
  private static let sampleBytes = 256 * 1024
  private static let cameraRollId = "camera-roll"
  private let queue = DispatchQueue(label: "app.warble.lark.media", qos: .utility, attributes: .concurrent)

  @objc func requestAccess(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(AccessArgs.self)
    PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
      // With limited access, let the user change which photos are shared.
      if status == .limited && args.full == true {
        DispatchQueue.main.async {
          if let controller = self.manager.viewController {
            PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: controller)
          }
        }
      }
      invoke.resolve(["granted": status == .authorized || status == .limited, "limited": status == .limited])
    }
  }

  /// The camera roll (every asset) plus the user's albums.
  @objc func listAlbums(_ invoke: Invoke) {
    queue.async {
      var albums: [[String: Any]] = [[
        "id": Self.cameraRollId, "name": "Camera Roll", "cameraRoll": true,
        "count": PHAsset.fetchAssets(with: Self.mediaOptions()).count,
      ]]
      PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil).enumerateObjects { collection, _, _ in
        let count = PHAsset.fetchAssets(in: collection, options: Self.mediaOptions()).count
        guard count > 0 else { return }
        albums.append([
          "id": collection.localIdentifier, "name": collection.localizedTitle ?? "Album",
          "count": count, "cameraRoll": false,
        ])
      }
      invoke.resolve(["albums": albums])
    }
  }

  @objc func listMedia(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ListArgs.self)
    queue.async {
      var seen = Set<String>()
      var items: [[String: Any]] = []
      let collect = { (assets: PHFetchResult<PHAsset>, albumId: String, album: String) in
        assets.enumerateObjects { asset, _, _ in
          guard !seen.contains(asset.localIdentifier),
                let item = Self.describe(asset, albumId: albumId, album: album) else { return }
          seen.insert(asset.localIdentifier)
          items.append(item)
        }
      }
      for id in args.albumIds {
        if id == Self.cameraRollId {
          collect(PHAsset.fetchAssets(with: Self.mediaOptions()), id, "Camera Roll")
        } else if let collection = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [id], options: nil).firstObject {
          collect(PHAsset.fetchAssets(in: collection, options: Self.mediaOptions()), id, collection.localizedTitle ?? "Album")
        }
      }
      invoke.resolve(["items": items])
    }
  }

  private static func mediaOptions() -> PHFetchOptions {
    let options = PHFetchOptions()
    options.predicate = NSPredicate(format: "mediaType == %d OR mediaType == %d",
                                    PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue)
    return options
  }

  private static func describe(_ asset: PHAsset, albumId: String, album: String) -> [String: Any]? {
    guard let resource = primaryResource(asset) else { return nil }
    let size = (resource.value(forKey: "fileSize") as? NSNumber)?.int64Value ?? 0
    guard size > 0 else { return nil }
    let mime = UTType(resource.uniformTypeIdentifier)?.preferredMIMEType ?? "application/octet-stream"
    let modified = asset.modificationDate ?? asset.creationDate ?? Date(timeIntervalSince1970: 0)
    return [
      "id": asset.localIdentifier, "name": resource.originalFilename, "albumId": albumId, "album": album,
      "size": size, "mimeType": mime, "modifiedAt": Int64(modified.timeIntervalSince1970 * 1000),
    ]
  }

  /// Hashes size plus the first 256 KiB. Reading the tail would require
  /// downloading whole iCloud originals, so iOS samples the head only.
  @objc func fingerprint(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(FingerprintArgs.self)
    queue.async {
      var result: [String: String] = [:]
      for id in args.ids {
        if let hash = self.headHash(id) { result[id] = hash }
      }
      invoke.resolve(["fingerprints": result])
    }
  }

  @objc func request(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(RequestArgs.self)
    guard let url = URL(string: args.url) else { return invoke.reject("Invalid URL") }
    var request = URLRequest(url: url, timeoutInterval: args.timeoutMs / 1000)
    request.httpMethod = args.method
    args.headers.forEach { request.setValue($1, forHTTPHeaderField: $0) }
    request.httpBody = args.body?.data(using: .utf8)
    URLSession.shared.dataTask(with: request) { data, response, error in
      Self.finish(invoke, data: data, response: response, error: error)
    }.resume()
  }

  @objc func upload(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(UploadArgs.self)
    guard let url = URL(string: args.url) else { return invoke.reject("Invalid URL") }
    guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [args.mediaId], options: nil).firstObject,
          let resource = Self.primaryResource(asset) else {
      return invoke.resolve(["status": 0, "body": "This item is no longer in the photo library"])
    }
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let options = PHAssetResourceRequestOptions()
    options.isNetworkAccessAllowed = true
    PHAssetResourceManager.default().writeData(for: resource, toFile: temp, options: options) { error in
      if let error = error {
        try? FileManager.default.removeItem(at: temp)
        return invoke.resolve(["status": 0, "body": "Could not read the item: \(error.localizedDescription)"])
      }
      var request = URLRequest(url: url, timeoutInterval: args.timeoutMs / 1000)
      request.httpMethod = "POST"
      args.headers.forEach { request.setValue($1, forHTTPHeaderField: $0) }
      URLSession.shared.uploadTask(with: request, fromFile: temp) { data, response, error in
        try? FileManager.default.removeItem(at: temp)
        Self.finish(invoke, data: data, response: response, error: error)
      }.resume()
    }
  }

  /// Background sync is Android-only; iOS suspends the app when it leaves the screen.
  @objc func configureBackground(_ invoke: Invoke) {
    invoke.resolve()
  }

  /// Favorites mirroring is Android-only for now.
  @objc func syncFavorites(_ invoke: Invoke) {
    invoke.resolve(["changed": false])
  }

  @objc func listFavorites(_ invoke: Invoke) {
    invoke.resolve(["items": [Any]()])
  }

  /// The photo viewer is Android-only for now, so the status bar stays.
  @objc func setStatusBarHidden(_ invoke: Invoke) {
    invoke.resolve()
  }

  @objc func deviceName(_ invoke: Invoke) {
    DispatchQueue.main.async { invoke.resolve(["name": UIDevice.current.name]) }
  }

  private func headHash(_ id: String) -> String? {
    guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject,
          let resource = Self.primaryResource(asset) else { return nil }
    let size = (resource.value(forKey: "fileSize") as? NSNumber)?.int64Value ?? 0
    var hasher = SHA256()
    hasher.update(data: Data("\(size):".utf8))
    var collected = 0
    let done = DispatchSemaphore(value: 0)
    let options = PHAssetResourceRequestOptions()
    options.isNetworkAccessAllowed = true
    var requestId: PHAssetResourceDataRequestID = 0
    requestId = PHAssetResourceManager.default().requestData(for: resource, options: options, dataReceivedHandler: { chunk in
      guard collected < Self.sampleBytes else { return }
      let slice = chunk.prefix(Self.sampleBytes - collected)
      hasher.update(data: slice)
      collected += slice.count
      if collected >= Self.sampleBytes { PHAssetResourceManager.default().cancelDataRequest(requestId) }
    }, completionHandler: { _ in done.signal() })
    done.wait()
    guard collected > 0 else { return nil }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined().prefix(32).description
  }

  private static func primaryResource(_ asset: PHAsset) -> PHAssetResource? {
    let resources = PHAssetResource.assetResources(for: asset)
    let preferred: [PHAssetResourceType] = asset.mediaType == .video ? [.video, .fullSizeVideo] : [.photo, .fullSizePhoto]
    return resources.first { preferred.contains($0.type) } ?? resources.first
  }

  private static func finish(_ invoke: Invoke, data: Data?, response: URLResponse?, error: Error?) {
    if let error = error { return invoke.reject(error.localizedDescription) }
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    invoke.resolve(["status": status, "body": String(data: data ?? Data(), encoding: .utf8) ?? ""])
  }
}

@_cdecl("init_plugin_media_library")
func initPlugin() -> Plugin {
  return MediaLibraryPlugin()
}
