# One process with a few threads. Without REDIS_URL the bookings live in this
# process's memory, so do not add workers unless Redis is set.
threads_count = ENV.fetch("RAILS_MAX_THREADS", 5)
threads threads_count, threads_count

port ENV.fetch("PORT", 3000)

plugin :tmp_restart
pidfile ENV["PIDFILE"] if ENV["PIDFILE"]
