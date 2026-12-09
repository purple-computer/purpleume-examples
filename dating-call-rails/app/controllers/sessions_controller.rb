# The demo's pages: sign in as Alex or Sam, then the phone. A stand-in for
# your sign-in and your app's pages.
class SessionsController < ApplicationController
  # GET /: the sign-in buttons, or the phone of the signed-in user.
  def show
    @me = session[:user] if Members.exists?(session[:user])
    if @me
      @name = Members.name(@me)
      @matches = Members.matches_of(@me)
      render :phone
    else
      render :sign_in
    end
  end

  # POST /sign-in: be the chosen user. Anyone can be anyone in the demo.
  def create
    if Members.exists?(params[:user])
      reset_session
      session[:user] = params[:user]
    end
    redirect_to root_path
  end

  # POST /sign-out
  def destroy
    reset_session
    redirect_to root_path
  end
end
