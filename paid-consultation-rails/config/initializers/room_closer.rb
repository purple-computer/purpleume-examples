# Closes the rooms of consultations that have ended, every 30 seconds, in a
# thread of the web server (bin/rails server). Closing a room twice does no
# harm, so several servers can each run it.
Rails.application.config.after_initialize do
  next unless defined?(Rails::Server) && ENV["PURPLEUME_API_SECRET"].present?

  Thread.new do
    loop do
      sleep 30
      Rails.application.executor.wrap do
        RoomCloser.new(BookingStore.new(Rails.cache), Purpleume::Client.new(ENV["PURPLEUME_API_SECRET"])).close_ended(Rules.now)
      end
    rescue StandardError => e
      Rails.logger.error("room closer: #{e.class}: #{e.message}")
    end
  end
end
