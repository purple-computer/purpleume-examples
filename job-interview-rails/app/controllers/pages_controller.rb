# The pages. Their scripts are app/javascript/home.js, interviewer.js,
# summary.js and candidate.js.
class PagesController < ApplicationController
  include InterviewerSession

  # The interviewers' pages go back to the sign-in form without the cookie.
  before_action -> { redirect_to root_path unless interviewer }, only: %i[interview summary]

  # Sign-in, scheduling and the list.
  def home
  end

  def interview
  end

  def summary
  end

  # The candidate's page. The key is after # in the link: the browser keeps it.
  def candidate
  end
end
