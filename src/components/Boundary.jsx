import { Component } from 'react'

// Catches a screen that failed to download or draw, so the navigation stays usable.
class Boundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="page" role="alert">
        <div className="card">
          <h1 className="title big">This page did not load</h1>
          <p>Your connection may have dropped, or the site was just updated. Reload the page to try again.</p>
          <div className="actions">
            <button type="button" className="button" onClick={() => window.location.reload()}>
              Reload the page
            </button>
          </div>
        </div>
      </div>
    )
  }
}

export default Boundary
