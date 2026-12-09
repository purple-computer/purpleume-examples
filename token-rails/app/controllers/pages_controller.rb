# frozen_string_literal: true

# The test page: sign in, ask for a token, join.
class PagesController < ApplicationController
  def index
    @user = current_user
  end
end
