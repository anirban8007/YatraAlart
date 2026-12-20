import React, { useState, useEffect, useRef } from 'react';
import { getSuggestions, geocode } from '../utils/api';
import { useApp } from '../context/AppContext';
import { getJSON, setJSON } from '../utils/storage';

export default function SearchBar({ onSelectDestination }) {
  const { currentLat, currentLng } = useApp();
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    async function loadHistory() {
      const savedHistory = await getJSON('searchHistory', []);
      setHistory(savedHistory);
    }
    loadHistory();
  }, []);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (query.length < 2) {
      setSuggestions([]);
      setLoading(false);
      return undefined;
    }

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const data = await getSuggestions(query, currentLat, currentLng);
        setSuggestions(data || []);
      } catch (e) {
        console.warn('Suggestion error', e);
        setSuggestions([]);
      }
      setLoading(false);
    }, 400);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const saveToHistory = async (item) => {
    let newHistory = history.filter((h) => h.label !== item.label);
    newHistory.unshift(item);
    if (newHistory.length > 5) {
      newHistory = newHistory.slice(0, 5);
    }
    setHistory(newHistory);
    await setJSON('searchHistory', newHistory);
  };

  const handleSelect = async (item) => {
    setQuery(item.label);
    setSuggestions([]);
    setShowDropdown(false);

    if (!item.lat || !item.lng) {
      setLoading(true);
      try {
        const geo = await geocode(item.label);
        if (geo && geo.lat && geo.lng) {
          await saveToHistory(geo);
          onSelectDestination(geo);
        } else {
          throw new Error('Invalid geocoding result');
        }
      } catch (e) {
        console.error('Geocoding error:', e);
        if (item.label) {
          await saveToHistory(item);
          onSelectDestination(item);
        }
      }
      setLoading(false);
    } else {
      await saveToHistory(item);
      onSelectDestination(item);
    }
  };

  const displayData = query.length < 2 ? history : suggestions;

  return (
    <div ref={containerRef} className="ya-search-container">
      <div className="ya-search-input-wrap">
        <span className="ya-search-icon">🔍</span>
        <input
          type="text"
          className="ya-search-input"
          placeholder="Search destination..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setShowDropdown(true);
          }}
          autoCorrect="off"
          onFocus={() => setShowDropdown(true)}
        />
        {loading && <div className="ya-spinner ya-spinner-sm" aria-label="Searching" />}
        {query.length > 0 && (
          <button
            type="button"
            className="ya-search-clear"
            onClick={() => {
              setQuery('');
              setShowDropdown(false);
            }}
            aria-label="Clear search"
          >
            ✕
          </button>
        )}
      </div>

      {showDropdown && displayData.length > 0 && (
        <div className="ya-search-dropdown">
          {query.length < 2 && <div className="ya-search-history-title">Recent Searches</div>}
          <div className="ya-search-list">
            {displayData.map((item, idx) => {
              const parts = (item.label || '').split(',');
              return (
                <button
                  key={`${item.label}-${idx}`}
                  type="button"
                  className="ya-search-item"
                  onClick={() => handleSelect(item)}
                >
                  <span className="ya-search-item-icon">
                    {query.length < 2 ? '🕒' : item.icon === 'train' ? '🚉' : '📍'}
                  </span>
                  <div className="ya-search-item-text">
                    <div className="ya-search-item-primary">{parts[0]}</div>
                    {parts.length > 1 && (
                      <div className="ya-search-item-secondary">{parts.slice(1).join(',')}</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
