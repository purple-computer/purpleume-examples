class ApplicationController < ActionController::Base
  # Forms send the authenticity token; the meeting page sends it in the
  # X-CSRF-Token header with each fetch.
  protect_from_forgery with: :exception
end
