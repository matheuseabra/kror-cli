require 'xcodeproj'

project_path = ARGV[0]
app_name     = ARGV[1]

project = Xcodeproj::Project.open(project_path)
target  = project.targets.find { |t| t.name == app_name }

unless target
  puts "Error: Target '#{app_name}' not found"
  exit 1
end

packages = [
  {
    name: 'supabase-swift',
    url: 'https://github.com/supabase/supabase-swift',
    version: '2.0.0',
    products: ['Supabase']
  },
  {
    name: 'purchases-ios',
    url: 'https://github.com/RevenueCat/purchases-ios',
    version: '4.0.0',
    products: ['RevenueCat']
  }
]

packages.each do |pkg|
  # Create remote package reference
  ref = project.new(Xcodeproj::Project::Object::XCRemoteSwiftPackageReference)
  ref.repositoryURL = pkg[:url]
  ref.requirement = { 'kind' => 'upToNextMajorVersion', 'minimumVersion' => pkg[:version] }
  project.root_object.package_references << ref

  pkg[:products].each do |product_name|
    dep = project.new(Xcodeproj::Project::Object::XCSwiftPackageProductDependency)
    dep.package = ref
    dep.product_name = product_name
    target.package_product_dependencies << dep
  end
end

project.save

puts "Added #{packages.length} SPM packages to #{project_path}"
