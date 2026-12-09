# The join form, the webinar page, the presenters' sign-in and the attendance page.
class PagesController < ApplicationController
  def home
    person ? render(:webinar) : render(:join)
  end

  def presenter; end

  # Who came and for how long, from the webhook. Presenters only.
  def attendance
    return redirect_to "/presenter" unless person&.dig(:role) == "presenter"

    @attendees = Attendance.new.summary
    @room = Purpleume.room
  end
end
