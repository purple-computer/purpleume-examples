# frozen_string_literal: true

ENV["RACK_ENV"] = "test"
require "minitest/autorun"
require "rack/test"
require "rack/session"
require_relative "../app"

FIXTURES = File.join(__dir__, "fixtures")
VECTORS = %w[token_vectors.json extra_token_vectors.json].flat_map do |f|
  JSON.parse(File.read(File.join(FIXTURES, f), encoding: "UTF-8"))["vectors"]
end
# A made-up secret of the right form, from the vectors. Nothing reaches purpleUMe.
SECRET = VECTORS.first["secret"]

def claims_of(token)
  part = token.split(".")[1]
  JSON.parse(part.tr("-_", "+/").ljust((part.length + 3) / 4 * 4, "=").unpack1("m0"))
end
