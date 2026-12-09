namespace :consultations do
  # The web server already does this every 30 seconds (config/initializers/room_closer.rb).
  # Run it by hand, or from cron, for example after the server was down at the end of a slot.
  desc "Close the rooms of consultations that have ended"
  task close_ended: :environment do
    puts "#{RoomCloser.new(BookingStore.new(Rails.cache), Purpleume::Client.new(ENV.fetch("PURPLEUME_API_SECRET"))).close_ended(Rules.now)} room(s) closed"
  end
end
