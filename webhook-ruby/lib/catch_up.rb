# frozen_string_literal: true

require "json"
require "net/http"
require "time"

# GET /v1/events lists the project's events of the last 30 days, whether or
# not a delivery reached this receiver. Each one goes through the same table,
# so the events already recorded are skipped by their id.
module CatchUp
  module_function

  # Yields each page's parsed body. A method of its own so the tests can stand in for the API.
  def pages(base, secret, since)
    cursor = nil
    loop do
      query = { "since" => Time.at(since).utc.iso8601, "limit" => "200" }
      query["cursor"] = cursor if cursor
      uri = URI("#{base.chomp("/")}/v1/events?#{URI.encode_www_form(query)}")
      req = Net::HTTP::Get.new(uri, "Authorization" => "Bearer #{secret}", "Accept" => "application/json")
      res = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 5, read_timeout: 10) do |http|
        http.request(req)
      end
      raise "GET /v1/events answered #{res.code}: #{res.body}" unless res.is_a?(Net::HTTPSuccess)

      page = JSON.parse(res.body)
      yield page
      cursor = page["nextCursor"]
      break if cursor.nil? || cursor.empty?
    end
  end

  # Returns [listed, new]; each new id is pushed on queue.
  def run(store, queue, since:, base: "https://api.purpleume.com", secret: ENV.fetch("PURPLEUME_API_SECRET"),
          source: method(:pages))
    listed = 0
    fresh = 0
    source.call(base, secret, since) do |page|
      page.fetch("data").each do |event|
        listed += 1
        next unless store.record(event, JSON.generate(event))

        fresh += 1
        queue << event["id"]
      end
    end
    [listed, fresh]
  end
end
