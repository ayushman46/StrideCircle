import { CONTACT } from '../lib/constants.js'

const Contact = () => (CONTACT ? <a href={`mailto:${CONTACT}`}>{CONTACT}</a> : <>contact address not set yet</>)

export default Contact
