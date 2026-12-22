Pod::Spec.new do |s|
  s.name = 'MicrocodeBotNotifications'
  s.version = '1.0.0'
  s.summary = 'Answers bot notifications without opening the app.'
  s.author = 'Microcode'
  s.homepage = 'https://github.com/spacefarers/microcode'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoNotifications'
  s.source_files = '*.swift'
end
