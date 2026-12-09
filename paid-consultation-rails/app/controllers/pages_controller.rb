# The pages. Their scripts are app/javascript/home.js, consultant.js and booking.js.
class PagesController < ApplicationController
  def home
  end

  def consultant
  end

  # The same page for both sides; it asks the server as this role, and the
  # server checks the cookie for it.
  def booking
    @role = params[:role]
  end
end
