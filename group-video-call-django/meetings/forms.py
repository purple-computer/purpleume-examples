from django import forms


class NewMeetingForm(forms.Form):
    passcode = forms.CharField(widget=forms.PasswordInput(attrs={"autocomplete": "current-password"}), max_length=200)
