# bin/rails server (and the Docker image) sweeps readings in a thread; the
# tests, the console and rake tasks do not.
Rails.application.config.after_initialize do
  SweepLoop.start if defined?(Rails::Server) || ENV["SWEEP_IN_PROCESS"] == "1"
end
