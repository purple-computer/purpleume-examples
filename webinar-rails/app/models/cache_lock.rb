# One lock for the stage, the votes and the attendance: a cache entry written
# only when it does not exist (SET NX on Redis). With REDIS_URL, every Puma
# process and server shares it, so each upvote counts once.
module CacheLock
  KEY = "wb:lock"

  class Busy < StandardError; end

  module_function

  # Runs the block while holding the lock: waits up to 3 seconds for it, and
  # the lock lets go by itself after 5 seconds if a process dies holding it.
  def hold(cache = Rails.cache)
    token = SecureRandom.hex(8)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 3
    until cache.write(KEY, token, unless_exist: true, expires_in: 5.seconds)
      raise Busy, "the webinar stayed locked for 3 seconds" if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

      sleep 0.02
    end
    begin
      yield
    ensure
      cache.delete(KEY) if cache.read(KEY) == token
    end
  end
end
