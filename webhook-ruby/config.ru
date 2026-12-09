# frozen_string_literal: true

# Started by Puma (see the Dockerfile) or `bundle exec rackup`.
require_relative "app"

secret = ENV.fetch("PURPLEUME_WEBHOOK_SECRET", "").strip
warn "Set PURPLEUME_WEBHOOK_SECRET (see .env.example): deliveries are answered 500 until then" if secret.empty?

store = EventStore.new(ENV.fetch("EVENTS_DB", "").then { |p| p.empty? ? "events.db" : p })
queue = Thread::Queue.new
WebhookApp.set :webhook_secret, secret
WebhookApp.set :store, store
WebhookApp.set :queue, queue
WebhookApp.start_worker(store, queue)

# Events recorded before the last stop but not handled yet.
store.unhandled.each { |id| queue << id }

# With an API key secret, read what was missed while this receiver was down.
api_secret = ENV.fetch("PURPLEUME_API_SECRET", "").strip
hours = Integer(ENV.fetch("PURPLEUME_CATCH_UP_HOURS", "").then { |h| h.empty? ? "24" : h })
if !api_secret.empty? && hours.positive?
  since = store.newest_created&.-(60) || (Time.now.to_i - (hours * 3600))
  base = ENV.fetch("PURPLEUME_API_BASE", "").then { |b| b.empty? ? "https://api.purpleume.com" : b }
  Thread.new do
    listed, fresh = CatchUp.run(store, queue, since: since, base: base, secret: api_secret)
    puts "catch-up: #{listed} events listed, #{fresh} new"
  rescue StandardError => e
    warn "could not catch up from GET /v1/events: #{e.message}"
  end
end

$stdout.sync = true
run WebhookApp
