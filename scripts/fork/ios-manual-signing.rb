#!/usr/bin/env ruby
# frozen_string_literal: true

# microcode: switches the Expo-generated iPhone app and its extensions to manual App Store signing
# for fork-ios.yml's TestFlight job. Needs the xcodeproj gem (CocoaPods ships it).
#
#   ruby scripts/fork/ios-manual-signing.rb bundle-ids <App.xcodeproj>
#     Prints the Release bundle ids of the app and extension targets, comma separated.
#   ruby scripts/fork/ios-manual-signing.rb apply <App.xcodeproj> <team id> <profiles.json>
#     profiles.json maps each bundle id to its profile name (scripts/fork/app-store-connect.ts).
#
# Signing is set per target so the Pods targets keep their own settings.

require 'json'
require 'xcodeproj'

RELEASE = 'Release'
IDENTITY = 'Apple Distribution'

def fail_with(message)
  warn "ios-manual-signing: #{message}"
  exit 1
end

def signed_targets(project)
  project.native_targets.select do |target|
    type = target.product_type.to_s
    type.start_with?('com.apple.product-type.application') || type.include?('extension')
  end
end

def bundle_ids(target)
  target.resolved_build_setting('PRODUCT_BUNDLE_IDENTIFIER', true).transform_values do |id|
    value = id.to_s.delete('"')
    fail_with("#{target.name} has an unresolved bundle id #{value.inspect}") if value.include?('$')
    value.empty? ? nil : value
  end
end

def release_bundle_id(target)
  bundle_ids(target)[RELEASE] || fail_with("#{target.name} has no #{RELEASE} bundle id")
end

def apply(project, team, profiles)
  attributes = (project.root_object.attributes['TargetAttributes'] ||= {})
  signed = signed_targets(project)
  unmapped = signed.map { |target| release_bundle_id(target) }.reject { |id| profiles.key?(id) }
  fail_with("no profile for #{unmapped.join(', ')}") unless unmapped.empty?
  unused = profiles.keys - signed.map { |target| release_bundle_id(target) }
  fail_with("no target has bundle id #{unused.join(', ')}") unless unused.empty?

  signed.each do |target|
    ids = bundle_ids(target)
    target.build_configurations.each do |config|
      profile = profiles[ids[config.name]]
      next unless profile

      settings = config.build_settings
      settings['CODE_SIGN_STYLE'] = 'Manual'
      settings['DEVELOPMENT_TEAM'] = team
      settings['CODE_SIGN_IDENTITY'] = IDENTITY
      settings['CODE_SIGN_IDENTITY[sdk=iphoneos*]'] = IDENTITY
      settings['PROVISIONING_PROFILE_SPECIFIER'] = profile
      settings.delete('PROVISIONING_PROFILE')
    end
    target_attributes = (attributes[target.uuid] ||= {})
    target_attributes['ProvisioningStyle'] = 'Manual'
    target_attributes['DevelopmentTeam'] = team
    puts "#{target.name}: #{ids[RELEASE]} -> #{profiles[ids[RELEASE]]}"
  end
  project.save
end

command, project_path, team, profiles_path = ARGV
fail_with('usage: see the header of this file') unless project_path && File.directory?(project_path)
project = Xcodeproj::Project.open(project_path)

case command
when 'bundle-ids'
  puts signed_targets(project).map { |target| release_bundle_id(target) }.uniq.join(',')
when 'apply'
  fail_with('apply needs <team id> <profiles.json>') unless team && !team.empty? && profiles_path
  apply(project, team, JSON.parse(File.read(profiles_path)))
else
  fail_with("unknown command #{command.inspect}")
end
