// macOS app-icon packaging: preserve the approved artwork, clip only its tile.
import AppKit
import ImageIO
import UniformTypeIdentifiers
let args = CommandLine.arguments
guard args.count == 3,
       let bitmap = NSBitmapImageRep(data: try Data(contentsOf: URL(fileURLWithPath: args[1]))),
       let original = bitmap.cgImage else { fatalError("Usage: package-app-icon.swift SOURCE.png OUTPUT.png") }
let size = 1024
let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                        bytesPerRow: size * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
context.interpolationQuality = .high
let tile = CGRect(x: 100, y: 100, width: 824, height: 824)
let shape = CGPath(roundedRect: tile, cornerWidth: 184, cornerHeight: 184, transform: nil)
context.setShadow(offset: CGSize(width: 0, height: -10), blur: 18,
                  color: CGColor(red: 0.16, green: 0.20, blue: 0.30, alpha: 0.18))
context.setFillColor(CGColor(red: 0.96, green: 0.97, blue: 1, alpha: 1))
context.addPath(shape); context.fillPath()
context.setShadow(offset: .zero, blur: 0, color: nil)
context.addPath(shape); context.clip()
context.draw(original, in: tile)
let result = context.makeImage()!
let url = URL(fileURLWithPath: args[2])
let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(destination, result, nil)
guard CGImageDestinationFinalize(destination) else { fatalError("Cannot write icon PNG") }
print("Packaged 1024px icon: rounded 824px tile with transparent corners")
