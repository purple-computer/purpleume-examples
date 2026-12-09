# Puma: RAILS_MAX_THREADS threads, on PORT (3000 on your computer; the
# Docker image sets 8080).
threads_count = ENV.fetch("RAILS_MAX_THREADS", 3)
threads threads_count, threads_count
port ENV.fetch("PORT", 3000)
plugin :tmp_restart
pidfile ENV["PIDFILE"] if ENV["PIDFILE"]
