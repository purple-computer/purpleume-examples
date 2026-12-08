# frozen_string_literal: true

# The smallest token server: POST /token and GET /healthz.
# It uses only the standard library (socket), one request per connection.
# Put the same two routes in your Rails, Sinatra or Rack application instead.

require "json"
require "socket"
require_relative "issue"

SECRET = ENV.fetch("PURPLEUME_API_SECRET", "")
PASSCODE = ENV.fetch("ROOM_PASSCODE", "")
REASONS = { 200 => "OK", 400 => "Bad Request", 401 => "Unauthorized", 404 => "Not Found",
            405 => "Method Not Allowed", 413 => "Content Too Large", 500 => "Internal Server Error" }.freeze

def respond(client, status, body)
  data = JSON.generate(body)
  client.write("HTTP/1.1 #{status} #{REASONS[status]}\r\nContent-Type: application/json\r\n" \
               "Cache-Control: no-store\r\nContent-Length: #{data.bytesize}\r\nConnection: close\r\n\r\n#{data}")
end

def handle(client)
  method, target = client.gets("\r\n")&.split(" ")
  length = 0
  while (line = client.gets("\r\n")) && line != "\r\n"
    name, value = line.split(":", 2)
    length = value.strip.to_i if name.casecmp?("content-length")
  end
  path = target.to_s.split("?").first
  if method == "GET" && path == "/healthz"
    respond(client, 200, { "ok" => true })
  elsif path != "/token"
    respond(client, 404, { "error" => "Not found" })
  elsif method != "POST"
    respond(client, 405, { "error" => "Use POST" })
  elsif length > 4096
    respond(client, 413, { "error" => "Too large" })
  else
    body = length.positive? ? client.read(length).to_s : ""
    respond(client, *Issue.call(body.force_encoding("UTF-8"), SECRET, PASSCODE))
  end
end

port = Integer(ENV.fetch("PORT", "").then { |p| p.empty? ? "8080" : p })
server = TCPServer.new("0.0.0.0", port)
puts "Listening on http://localhost:#{port}"
loop do
  client = server.accept
  Thread.new(client) do |c|
    handle(c)
  rescue StandardError => e
    warn e.message
  ensure
    c.close
  end
end
