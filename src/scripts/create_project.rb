require 'xcodeproj'

app_name   = ARGV[0]
bundle_id  = ARGV[1]
team_id    = ARGV[2]
output_dir = ARGV[3]

project_path = File.join(output_dir, "#{app_name}.xcodeproj")
project = Xcodeproj::Project.new(project_path)

target = project.new_target(:application, app_name, :ios, '16.4')

# Create main group structure
src_group = project.main_group.new_group(app_name)

target.build_configurations.each do |config|
  config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = bundle_id
  config.build_settings['DEVELOPMENT_TEAM']          = team_id
  config.build_settings['SWIFT_VERSION']             = '5.8'
  config.build_settings['MARKETING_VERSION']         = '1.0.0'
  config.build_settings['CURRENT_PROJECT_VERSION']   = '1'
  config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '16.4'
  config.build_settings['GENERATE_INFOPLIST_FILE']   = 'YES'
  config.build_settings['INFOPLIST_KEY_UIApplicationSceneManifest_Generation'] = 'YES'
  config.build_settings['INFOPLIST_KEY_UIApplicationSupportsIndirectInputEvents'] = 'YES'
  config.build_settings['INFOPLIST_KEY_UILaunchScreen_Generation'] = 'YES'
  config.build_settings['INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad'] = 'UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight'
  config.build_settings['INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone'] = 'UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight'
  config.build_settings['ASSETCATALOG_COMPILER_APPICON_NAME'] = 'AppIcon'
  config.build_settings['ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME'] = 'AccentColor'
  config.build_settings['ENABLE_PREVIEWS'] = 'YES'
  config.build_settings['CODE_SIGN_STYLE'] = 'Automatic'
  config.build_settings['PRODUCT_NAME'] = '$(TARGET_NAME)'
  config.build_settings['SWIFT_EMIT_LOC_STRINGS'] = 'YES'
end

project.save

puts "Created #{project_path}"
