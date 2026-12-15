require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "RehabPoseLandmarker"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = "https://physiomirror.local"
  s.license      = package["license"] || "Apache-2.0"
  s.authors      = "PhysioMirror"

  s.platforms    = { :ios => min_ios_version_supported }
  s.source       = { :git => "https://physiomirror.local", :tag => "#{s.version}" }

  s.source_files = [
    # Implementation (Swift)
    "ios/**/*.{swift}",
    # Autolinking/Registration (Objective-C++)
    "ios/**/*.{m,mm}",
    # Implementation (C++ objects)
    "cpp/**/*.{hpp,cpp}",
  ]

  load 'nitrogen/generated/ios/RehabPoseLandmarker+autolinking.rb'
  add_nitrogen_files(s)

  # Frame / HybridFrameSpec types
  s.dependency 'VisionCamera'
  # MediaPipe BlazePose (Apache-2.0)
  s.dependency 'MediaPipeTasksVision'

  s.dependency 'React-jsi'
  s.dependency 'React-callinvoker'
  install_modules_dependencies(s)
end
