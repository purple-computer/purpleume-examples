# Runs the sweep every 10 seconds in a thread of the web server, so that
# readings end and are charged while nobody has a page open. Started by
# config/initializers/sweep_loop.rb when the app runs as a server. With
# several processes or servers, each runs it; the store's locks let one win
# each step.
module SweepLoop
  INTERVAL = 10

  module_function

  def start
    Rails.logger.info("sweeping readings every #{INTERVAL} seconds")
    Thread.new do
      loop do
        sleep INTERVAL
        Rails.application.executor.wrap do
          done = Sweeper.new.sweep((Time.now.to_f * 1000).to_i)
          Rails.logger.info("sweep: #{done.join(' ')}") if done.any?
        end
      rescue StandardError => e
        Rails.logger.error("sweep: #{e.message}")
      end
    end
  end
end
