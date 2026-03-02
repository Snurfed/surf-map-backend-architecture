from selenium import webdriver
import time

# Start Safari WebDriver
driver = webdriver.Safari()

# Open Google
driver.get("https://www.google.com")

# Print page title
print("Page Title:", driver.title)

# Keep the browser open for 10 seconds
time.sleep(10)

# Close the browser
driver.quit()
