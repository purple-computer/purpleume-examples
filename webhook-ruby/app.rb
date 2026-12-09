# frozen_string_literal: true

# A purpleUMe webhook receiver in Sinatra: verify the signature on the raw
# body, record the event id once in SQLite, answer at once, and let a
# background thread keep the attendance of each room.

require "json"
require "sinatra/base"
require_relative "lib/signature"
require_relative "lib/event_store"
require_relative "lib/catch_up"

class WebhookApp < Sinatra::Base
  MAX_BODY = 64 * 1024

  set :show_exceptions, false
  set :raise_errors, false
  # Webhooks come from purpleUMe's servers, not from browsers: the host check
  # and the CSRF-style protections of rack-protection do not apply here.
  set :host_authorization, { permitted_hosts: [] }

  # The worker: applies each queued event in its own transaction. An event
  # whose work fails stays unhandled in the table and is tried again at the
  # next start.
  def self.start_worker(store, queue)
    Thread.new do
      while (id = queue.pop)
        begin
          type = store.handle(id)
          puts "handled #{id} #{type}" if type
        rescue StandardError => e
          warn "could not handle #{id}: #{e.message}"
        end
      end
    end
  end

  get "/healthz" do
    content_type :json
    JSON.generate(ok: true)
  end

  # purpleume:excerpt start
  post "/webhooks/purpleume" do
    secret = settings.webhook_secret
    halt 500, "not configured" if secret.to_s.empty?
    halt 413, "too large" if request.content_length.to_i > MAX_BODY

    # The bytes as they arrived: the signature covers them, not a parsed hash.
    body = request.body.read(MAX_BODY + 1).to_s
    halt 413, "too large" if body.bytesize > MAX_BODY
    begin
      Signature.verify!(body, request.env["HTTP_PURPLEUME_SIGNATURE"], secret)
    rescue Signature::Rejected => e
      warn "Rejected a delivery: #{e.message}"
      halt 400, "invalid signature"
    end

    # Only now does a JSON parser see the body.
    event = JSON.parse(body) rescue nil
    halt 400, "not an event" unless event.is_a?(Hash) && event["id"] && event["type"] && event["created"]

    # A retry or a resend: answer 2xx so the retries stop, and do nothing.
    halt 200, "duplicate" unless settings.store.record(event, body)

    puts "accepted #{event["id"]} #{event["type"]}"
    # The worker thread does the work after this answer; purpleUMe waits at most 10 seconds.
    settings.queue << event["id"]
    "ok"
  end
  # purpleume:excerpt end
end
