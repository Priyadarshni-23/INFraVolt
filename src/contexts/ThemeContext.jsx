import { useCallback, useEffect, useMemo, useState } from 'react'
import ThemeContext from './themeContext.js'

function getSystemTheme() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(() => {
    const initialTheme = document.documentElement.dataset.theme
    return initialTheme === 'dark' || initialTheme === 'light' ? initialTheme : getSystemTheme()
  })

  useEffect(() => {
    const themeColor = document.querySelector('meta[name="theme-color"]')
    if (themeColor) {
      themeColor.setAttribute('content', theme === 'dark' ? '#151a17' : '#f7f5ef')
    }
  }, [theme])

  const toggleTheme = useCallback(() => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = nextTheme
    setTheme(nextTheme)

    try {
      localStorage.setItem('infravolt-theme', nextTheme)
    } catch (error) {
      console.error('Unable to save the INFraVolt theme preference.', error)
    }
  }, [theme])

  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
