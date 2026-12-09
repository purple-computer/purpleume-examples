namespace :readings do
  desc "End readings whose time is up and charge ended ones"
  task sweep: :environment do
    Sweeper.new.sweep((Time.now.to_f * 1000).to_i).each { |line| puts line }
  end
end
